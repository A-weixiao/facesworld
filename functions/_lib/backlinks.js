// ==============================================================
// functions/_lib/backlinks.js
// 反链预计算：全量扫描所有根目录 HTML，生成 backlinks.json
// ==============================================================

import { getFileRaw, safeUpdate } from './github.js';
import { listPages } from './pages.js';

const BACKLINKS_FILE = 'backlinks.json';

// 并发上限（Contents API 建议 ≤10；太高的并发会触发 secondary rate limit）
const CONCURRENCY = 3;

// 匹配 href="/xxx.html" / href='/xxx.html' / href="xxx.html"
const LINK_RE = /href\s*=\s*["']\/?([a-zA-Z0-9_\-\.]+\.html?)(?:[#?][^"']*)?["']/gi;

// 错误收集（每次 rebuild 前清空）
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

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = [];
  for (let w = 0; w < Math.min(limit, items.length); w++) {
    workers.push((async function () {
      while (true) {
        const i = cursor++;
        if (i >= items.length) return;
        try {
          results[i] = await fn(items[i], i);
        } catch (e) {
          results[i] = null;
        }
        // 请求之间短暂延迟，避免触发 secondary rate limit
        await new Promise(function (r) { setTimeout(r, 80); });
      }
    })());
  }
  await Promise.all(workers);
  return results;
}

// 剥掉"非内容"区域，只留正文
//   1. HTML 注释
//   2. <header class="site-header">…</header>
//      非默认板式的页面需手写 <header> 覆盖标题/副标题/头图，
//      里面的 <a href="/"> 是板式装饰，不是内容引用
function stripComments(html) {
  var s = String(html);

  // 移除 HTML 注释
  s = s.replace(/<!--[\s\S]*?-->/g, '');

  // 移除 <header>…</header>（不区分大小写，允许属性）
  s = s.replace(/<header\b[^>]*>[\s\S]*?<\/header>/gi, '');

  return s;
}

export async function rebuildBacklinks(token, env) {
  const fetchErrors = [];
  fetchErrors.length = 0;

  const pages = await listPages(env);

  const validPages = pages.filter(function (p) {
    const path = String(p.path || '').replace(/^\//, '');
    return path && /^[a-zA-Z0-9_\-\.]+\.html?$/i.test(path);
  });

  const paths = validPages.map(function (p) {
    return String(p.path || '').replace(/^\//, '');
  });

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
      const target = m[1];
      if (target === src) continue;
      if (seen[target]) continue;
      seen[target] = 1;

      if (!incoming[target]) incoming[target] = [];
      incoming[target].push({
        path:     '/' + src,
        title:    rec.title || rec.path,
        //  只存 authorId，用户名由 /api/backlinks 每次查 D1 得到
        //  这样改名后不用重建反链
        authorId: (rec.authorId != null) ? rec.authorId : null
      });
    }
  }

  const result = {};
  Object.keys(incoming).forEach(function (target) {
    if (incoming[target].length) {
      result['/' + target] = incoming[target];
    }
  });

  const json = JSON.stringify(result, null, 2) + '\n';
  const targetCount = Object.keys(result).length;

  //  用 safeUpdate 包一层：并发 rebuild 时自动重试
  //  （publish / move / delete 都会触发 rebuild，并发很常见）
  //  mutator 忽略参数，直接返回完整 JSON —— 不是读-改-写，是覆盖写
  await safeUpdate(
    token,
    BACKLINKS_FILE,
    function () {
      return json;
    },
    'Rebuild backlinks (' + targetCount + ' targets)'
  );

  return {
    success: true,
    pageCount: paths.length,
    targetCount: Object.keys(result).length,
    _debug: {
      nonNullHtmls: htmls.filter(function (h) { return h; }).length,
      firstHtmlLen: htmls[0] ? htmls[0].length : 0,
      firstHtmlHead: htmls[0] ? htmls[0].slice(0, 120) : null,
      samplePaths: paths.slice(0, 3),
      errors: fetchErrors
    }
  };
}