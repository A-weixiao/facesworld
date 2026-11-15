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
// 完成后异步重建。也可由 /api/rebuild 手动触发。

import { getFileRaw, safeUpdate } from './github.js';
import { listPages } from './pages.js';

const BACKLINKS_FILE = 'json/backlinks.json';

// Contents API 建议并发数不超过 10。并发过高会触发 secondary rate
// limit。
const CONCURRENCY = 3;

// 匹配 href="/xxx" / href='/xxx' / href="xxx.html"
const LINK_RE = /href\s*=\s*["']\/?([a-z0-9_\-]+)(?:\.html?)?(?:[#?][^"']*)?["']/gi;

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

    LINK_RE.lastIndex = 0;
    let m;
    while ((m = LINK_RE.exec(stripped)) !== null) {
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
        // 仅存 authorId。用户名由 /api/backlinks 每次查询 D1 获取，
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
