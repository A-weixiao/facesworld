// 反链预计算
// 依赖：github.js / pages.js
//
// 扫描所有根目录 HTML，提取 href 链接，生成 backlinks.json。
// backlinks.json 的结构：
//   {
//     "<target 完整路径>": [
//       { path: "<来源页面>", title: "<来源标题>", authorId: <number|null> },
//       ...
//     ]
//   }
//
// 触发时机：publish-draft / rename-page / move-page / delete-page
// 完成后异步重建。也可由 /api/ops/rebuild 手动触发。

import { getFileRaw, safeUpdate } from './github.js';
import { listPages } from './pages.js';

const BACKLINKS_FILE = 'json/backlinks.json';

// Contents API 建议并发数不超过 10。并发过高会触发 secondary rate
// limit。
const CONCURRENCY = 3;

// 匹配 href="/xxx" / href='/xxx' / href="xxx.html"
//
// 注意：这是**函数**而不是模块级正则。
//
// 原先是 `const LINK_RE = /.../gi`，带全局标志的 RegExp 有 lastIndex 状态，
// 跨调用残留。旧代码在每个页面的循环开头手动 `LINK_RE.lastIndex = 0` 兜住，
// 但那只覆盖了"正常跑完"的情形：循环里一旦 break 或抛错，lastIndex 会带
// 到下一页，导致从中间位置开始匹配、漏掉链接。
//
// 每次扫描返回一个新正则，从根本上没有这个状态。
function makeLinkRegex() {
  return /href\s*=\s*["']\/?([a-z0-9_\-]+)(?:\.html?)?(?:[#?][^"']*)?["']/gi;
}

// ============================================================
// page_links 的维护：改名 / 移动 / 删除时同步这张表
// ============================================================
//
// page_links 是 /api/search/backlinks 的数据源（source → target 的出链表），
// 由 api/page-content.js 在保存页面时全量重写。
//
// 但"全量重写"只覆盖了**内容变化**这一条路径。页面的路径本身变化时
// （改名、移动、删除），表里的旧路径不会被任何人改写 —— 于是：
//
//   · 页面 A 改名成 B：所有 source = '/A.html' 的行留在表里，
//     而 pages 表里已经没有 A，反链面板对 A 显示一条指向死路径的条目
//   · 页面被删除：同上，而且 target 侧也会留下指向它的行
//
// 下面两个函数由 renamePageInD1 / delete-page 调用，与 pages /
// forum_comments / page_ratings 的更新放在同一个 batch 里，保证同生共死。
//
// 注意与 page-rename.js 的关系：renamePageInD1 里也有两条一模一样的
// UPDATE page_links。那不是重复实现，而是**有意的内联** —— 那里必须和
// 其它五张表的更新处在同一个 batch 里才算原子；调用本文件的两个函数会
// 多一次往返，且中途失败会留下"pages 改了、page_links 没改"的半状态。
//
// 分工：
//   renamePageInD1  页面改名/移动（需要与其它表同事务）→ 内联
//   removePageLinks 删除页面（可以独立失败）           → 调用本函数
//
// 历史上 removePageLinks 在正式页面分支被内联过，但草稿分支漏了；
// 现在草稿分支显式调用它。

/**
 * 页面路径变了：把它作为 source 或被指向的 target 的行都改到新路径。
 *
 * 为什么要同时改两侧：一个页面既能链出（source），也能被链（target）。
 * 只改一侧的话，改名后"它链出去的"和"链到它的"会有一半断掉。
 *
 * 注意：改名后页面内容里指向自己的链接不受影响（自链接本来就被排除），
 * 但**别的页面里的链接文本**仍指向旧路径 —— 那部分由
 * syncBacklinksAfterMove() 去改文件内容，两者配合才完整。
 */
export async function renamePageLinks(env, fromPath, toPath) {
  const fromFull = fullPath(fromPath);
  const toFull = fullPath(toPath);

  await env.DB.batch([
    env.DB.prepare('UPDATE page_links SET source = ? WHERE source = ?').bind(toFull, fromFull),
    env.DB.prepare('UPDATE page_links SET target = ? WHERE target = ?').bind(toFull, fromFull),
  ]);
}

/**
 * 页面被删除：清掉它作为 source 的行，以及所有指向它的行。
 *
 * 只清 source 不够 —— 别的页面仍链向它，那些 target 行会变成死链，
 * 反链面板会一直显示"某人链到了这个已经不存在的页面"。
 */
export async function removePageLinks(env, pagePath) {
  const full = fullPath(pagePath);

  await env.DB.batch([
    env.DB.prepare('DELETE FROM page_links WHERE source = ?').bind(full),
    env.DB.prepare('DELETE FROM page_links WHERE target = ?').bind(full),
  ]);
}

/**
 * 同名页面被"空位让位"式的级联下推时用（trimmed_ → old_）。
 *
 * 与 renamePageLinks 的差别只在于容错：级联重命名是 best-effort 的
 * （页面可能在 pages 表里没记录），表不存在或行冲突都不该让整条链失败。
 */
export async function renamePageLinksSafe(env, fromPath, toPath) {
  try {
    await renamePageLinks(env, fromPath, toPath);
  } catch (e) {
    console.warn('[backlinks] page_links 迁移失败（已忽略）:', fromPath, '→', toPath, e && e.message);
  }
}

/** 路径统一成带前导斜杠的形式。 */
export function fullPath(p) {
  return '/' + String(p || '').replace(/^\//, '');
}

// 单次抓取失败时记录前 5 条错误，便于排查网络或权限问题。
async function fetchRaw(token, path, errors) {
  try {
    return await getFileRaw(token, path);
  } catch (e) {
    if (errors && errors.length < 5) {
      errors.push({ path: path, error: String(e.message || e) });
    }
    return null;
  }
}

// 并发受限的 map。每个 worker 处理一个任务后随机延迟 80ms，
// 避免持续高压请求触发限流。
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = [];
  for (let w = 0; w < Math.min(limit, items.length); w++) {
    workers.push(
      (async function () {
        while (true) {
          const i = cursor++;
          if (i >= items.length) return;
          try {
            results[i] = await fn(items[i], i);
          } catch (e) {
            results[i] = null;
          }
          await new Promise(function (r) {
            setTimeout(r, 80);
          });
        }
      })(),
    );
  }
  await Promise.all(workers);
  return results;
}

// 剥离非内容区域：
//   1. HTML 注释
//   2. <header>…</header>——非默认板式页面手写的 header 属于板式
//      装饰，不是内容引用。
function stripComments(html) {
  let s = String(html);

  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<header\b[^>]*>[\s\S]*?<\/header>/gi, '');

  return s;
}

export async function rebuildBacklinks(token, env) {
  const fetchErrors = [];
  fetchErrors.length = 0;

  const pages = await listPages(env);

  const validPages = pages.filter(function (p) {
    const path = String(p.path || '').replace(/^\//, '');
    return path && /^[a-z0-9_\-]+\.html?$/i.test(path);
  });

  const paths = validPages.map(function (p) {
    return String(p.path || '').replace(/^\//, '');
  });

  const validPaths = new Set(paths);

  const htmls = await mapLimit(paths, CONCURRENCY, function (p) {
    return fetchRaw(token, p, fetchErrors);
  });

  const incoming = {};

  for (let i = 0; i < paths.length; i++) {
    const html = htmls[i];
    if (!html) continue;

    const src = paths[i];
    const rec = validPages[i];
    const stripped = stripComments(html);
    const seen = {};

    // 每个页面用一个新的正则实例：没有跨页残留的 lastIndex，
    // 也就不需要手动重置（reset 只能覆盖正常跑完的情形）。
    const linkRe = makeLinkRegex();
    let m;
    while ((m = linkRe.exec(stripped)) !== null) {
      let target = m[1];
      // 正则同时匹配带与不带 .html 的链接，统一补全为 D1 中的格式
      if (!/\.html?$/i.test(target)) target += '.html';
      if (target === src) continue;
      // 仅保留 pages 表中存在的路径，过滤 /users、/local--files 等
      // 非页面路径的误匹配
      if (!validPaths.has(target)) continue;
      if (seen[target]) continue;
      seen[target] = 1;

      if (!incoming[target]) incoming[target] = [];
      incoming[target].push({
        path: '/' + src,
        title: rec.title || rec.path,
        // 仅存 authorId。用户名由 /api/search/backlinks 每次查询 D1 获取，
        // 用户改名后无需重建反链。
        authorId: rec.authorId != null ? rec.authorId : null,
      });
    }
  }

  const result = {};
  Object.keys(incoming).forEach(function (target) {
    if (incoming[target].length) {
      result['/' + target] = incoming[target];
    }
  });

  const jsonText = JSON.stringify(result, null, 2) + '\n';
  const targetCount = Object.keys(result).length;

  await safeUpdate(
    token,
    BACKLINKS_FILE,
    function () {
      return jsonText;
    },
    'Rebuild backlinks (' + targetCount + ' targets)',
  );

  return {
    success: true,
    pageCount: paths.length,
    targetCount: Object.keys(result).length,
    _debug: {
      nonNullHtmls: htmls.filter(function (h) {
        return h;
      }).length,
      firstHtmlLen: htmls[0] ? htmls[0].length : 0,
      firstHtmlHead: htmls[0] ? htmls[0].slice(0, 120) : null,
      samplePaths: paths.slice(0, 3),
      errors: fetchErrors,
    },
  };
}
