// 页面路径重命名的公共逻辑
// 依赖：github.js
//
// 使用方：
//   publish-draft.js  发布后将 trimmed-xxx.html 降级为 old-xxx.html
//   move-page.js      移动页面时的级联下推与回滚
//
// 下推规则：
//   trimmed-xxx.html    → old-xxx.html
//   old-xxx.html        → old-old-xxx.html
//   old-old-xxx.html    → old-old-old-xxx.html
//   xxx.html            → old-xxx.html

import { getFileMeta, getFileRaw, putFile, deleteFile } from './github.js';

const MAX_CASCADE = 20;

// 归档前缀用连字符。
//
// 曾经这里是 `old_`（下划线），而仓库里真实存在的归档是 `old-hub.html`、
// `trimmed-hub.html`（连字符）。两种前缀同时存在意味着：
//   · pushDownName('trimmed-hub.html') 会找 'trimmed_…'，永远不匹配
//     真实的 trimmed-hub.html，于是退化成 "old_trimmed-hub.html"
//   · 级联下推探测不到已有的 old-hub.html，每次都以为是空位
//
// docs 与历史文件都按连字符命名，所以这里统一到 `old-`。
//
// **导出**：`api/page/move.js` 的 computeNewPath 曾经手写了一套下划线版本，
// 与这里完全相反 —— 于是"移动页面"写出 old_hub.html，而级联链与侧栏
// （/old-hub）都看不见它。两处共用一个常量，才不会有第三套规范再长出来。
export const ARCHIVE_PREFIX = 'old-';
export const RETIRED_PREFIX = 'trimmed-';

// 返回下推一级后的路径。目录部分保持不变。
export function pushDownName(path) {
  const slashIdx = path.lastIndexOf('/');
  const dir = slashIdx >= 0 ? path.slice(0, slashIdx + 1) : '';
  const name = slashIdx >= 0 ? path.slice(slashIdx + 1) : path;

  // trimmed-xxx.html → old-xxx.html
  const m = name.match(new RegExp('^' + RETIRED_PREFIX + '(.+)\\.(html?)$', 'i'));
  if (m) {
    return dir + ARCHIVE_PREFIX + m[1] + '.' + m[2];
  }

  // 其它（含已经带 old- 的）再下推一级：old-x → old-old-x
  return dir + ARCHIVE_PREFIX + name;
}

// 探测级联链，返回 [{from, to}, ...]，从浅到深。
// 最深一条的 to 为空位。
//
// 超过 MAX_CASCADE 层时抛出异常，避免异常数据导致无限循环。
export async function findCascadeMoves(token, path) {
  const moves = [];
  let current = path;

  while (true) {
    const meta = await getFileMeta(token, current);
    if (!meta) break;
    const next = pushDownName(current);
    moves.push({ from: current, to: next });
    current = next;

    if (moves.length >= MAX_CASCADE) {
      throw new Error('级联层数超过 ' + MAX_CASCADE + ' 层，可能有异常');
    }
  }

  return moves;
}

// 重命名单个文件：读取原内容，写入新路径，删除旧文件。
export async function renamePageFile(token, from, to) {
  const content = await getFileRaw(token, from);
  if (content === null) throw new Error('源文件不存在：' + from);

  await putFile(token, to, content, 'Cascade rename: ' + from + ' → ' + to);

  const meta = await getFileMeta(token, from);
  if (meta) {
    await deleteFile(token, from, 'Cascade remove: ' + from, meta.sha);
  }
}

// 同步更新 D1 中与路径相关的表：
//   pages / forum_comments / page_ratings / page_links / pages_fts
//
// page_links 是 /api/search/backlinks 的数据源。级联下推（trimmed- → old- →
// old-old-…）同样是"页面路径变了"，不改的话每次归档降级都会在反链
// 面板里留下一层死链。
//
// ── 为什么把它拆成"构造语句"和"提交"两步 ─────────────────────
//
// `api/page/rename.js` 与 `api/page/move.js` 各自手写过一份 batch，
// 两份都只更新五张表、漏了 pages_fts。上一轮给这里补 FTS 时，
// 那两个真正的调用点没跟上 —— 于是"改名后页面从搜索里消失"这个 bug
// 只在一个无人调用的副本里被修好了。
//
// 现在两个端点都从 pathRenameStatements() 取语句，与级联下推共用同一份
// 定义。**任何新增的"跟着路径走的表"只需要往这一个数组里加一行**，
// 不可能再出现"某个调用点漏了一张表"。
export function pathRenameStatements(env, from, to) {
  const fromFull = '/' + from;
  const toFull = '/' + to;

  const stmts = [
    env.DB.prepare('UPDATE pages SET path = ? WHERE path = ?').bind(toFull, fromFull),
    env.DB.prepare('UPDATE forum_comments SET path = ? WHERE path = ?').bind(toFull, fromFull),
    env.DB.prepare('UPDATE page_ratings SET path = ? WHERE path = ?').bind(toFull, fromFull),
    env.DB.prepare('UPDATE page_links SET source = ? WHERE source = ?').bind(toFull, fromFull),
    env.DB.prepare('UPDATE page_links SET target = ? WHERE target = ?').bind(toFull, fromFull),
  ];

  // 全文索引也要跟着改。
  //
  // pages_fts 存的就是 path，而 search.js 的查询是
  //   JOIN pages p ON p.path = f.path
  // 所以改名之后：pages 里有新路径、pages_fts 里还是旧路径 —— JOIN 不上，
  // 这个页面从全文搜索里彻底消失，直到下次编辑保存重新 indexPage 才自愈。
  //
  // delete-page.js 早就做了 removePageIndex，改名/移动这两条路径漏了。
  //
  // 写法与 search-index.js 保持一致（先 DELETE 再 INSERT），不用 FTS5 的
  // 'delete' 特别命令 —— 后者依赖 external content 表配置，而这里的
  // pages_fts 是普通 FTS5 表，两种写法混用会留下删不掉的幽灵行。
  stmts.push(
    env.DB.prepare('DELETE FROM pages_fts WHERE path = ?').bind(fromFull),
    // 直接用已经改好的 pages 行重建索引，避免把旧正文搬过来
    env.DB.prepare(
      'INSERT INTO pages_fts (path, title, body) SELECT path, title, ? FROM pages WHERE path = ?',
    ).bind('', toFull),
  );

  return stmts;
}

export async function renamePageInD1(env, from, to) {
  await env.DB.batch(pathRenameStatements(env, from, to));
}

// 高层封装：将 path 空出（级联下推），返回 { count }。
// 从最深端开始执行，保证每一步的目标位为空。
export async function cascadePushDown(token, env, path) {
  const moves = await findCascadeMoves(token, path);

  for (let i = moves.length - 1; i >= 0; i--) {
    const mv = moves[i];
    await renamePageFile(token, mv.from, mv.to);
    await renamePageInD1(env, mv.from, mv.to);
  }

  return { count: moves.length };
}

// 单文件重命名（如 trimmed-xxx → old-xxx）。
// 前提：目标位已被调用方 cascadePushDown 空出。
export async function renameSinglePage(token, env, from, to) {
  await renamePageFile(token, from, to);
  await renamePageInD1(env, from, to);
}
