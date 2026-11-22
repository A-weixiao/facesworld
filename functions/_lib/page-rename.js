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

// 返回下推一级后的路径。目录部分保持不变。
export function pushDownName(path) {
  const slashIdx = path.lastIndexOf('/');
  const dir = slashIdx >= 0 ? path.slice(0, slashIdx + 1) : '';
  const name = slashIdx >= 0 ? path.slice(slashIdx + 1) : path;

  const m = name.match(/^trimmed_(.+)\.(html?)$/i);
  if (m) {
    return dir + 'old_' + m[1] + '.' + m[2];
  }

  return dir + 'old_' + name;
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
//   pages / forum_comments / page_ratings / page_links
//
// page_links 是 /api/backlinks 的数据源。级联下推（trimmed- → old- →
// old-old-…）同样是"页面路径变了"，不改的话每次归档降级都会在反链
// 面板里留下一层死链。
export async function renamePageInD1(env, from, to) {
  const fromFull = '/' + from;
  const toFull = '/' + to;

  await env.DB.batch([
    env.DB.prepare('UPDATE pages SET path = ? WHERE path = ?').bind(toFull, fromFull),
    env.DB.prepare('UPDATE forum_comments SET path = ? WHERE path = ?').bind(toFull, fromFull),
    env.DB.prepare('UPDATE page_ratings SET path = ? WHERE path = ?').bind(toFull, fromFull),
    env.DB.prepare('UPDATE page_links SET source = ? WHERE source = ?').bind(toFull, fromFull),
    env.DB.prepare('UPDATE page_links SET target = ? WHERE target = ?').bind(toFull, fromFull),
  ]);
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
