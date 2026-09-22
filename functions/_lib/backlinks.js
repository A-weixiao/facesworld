// ==============================================================
// functions/_lib/backlinks.js
// 反链预计算：全量扫描所有根目录 HTML，生成 backlinks.json
// ==============================================================

import {
  getFileRaw, getFileMeta, putFile
} from './github.js';

const PAGES_FILE     = 'pages.json';
const BACKLINKS_FILE = 'backlinks.json';

// 并发上限（Contents API 建议 ≤10；太高的并发会触发 secondary rate limit）
const CONCURRENCY = 3;

// 匹配 href="/xxx.html" / href='/xxx.html' / href="xxx.html"
const LINK_RE = /href\s*=\s*["']\/?([a-zA-Z0-9_\-\.]+\.html?)(?:[#?][^"']*)?["']/gi;

// 错误收集（每次 rebuild 前清空）
const fetchErrors = [];

async function fetchRaw(token, path) {
  try {
    return await getFileRaw(token, path);
  } catch (e) {
    if (fetchErrors.length < 5) {
      fetchErrors.push({ path: path, error: String(e.message || e) });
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
//      里面的 <a href="/index.html"> 是板式装饰，不是内容引用
function stripComments(html) {
  var s = String(html);

  // 移除 HTML 注释
  s = s.replace(/<!--[\s\S]*?-->/g, '');

  // 移除 <header>…</header>（不区分大小写，允许属性）
  s = s.replace(/<header\b[^>]*>[\s\S]*?<\/header>/gi, '');

  return s;
}

export async function rebuildBacklinks(token) {
  fetchErrors.length = 0;

  const pagesRaw = await getFileRaw(token, PAGES_FILE);
  if (!pagesRaw) return { success: false, reason: 'pages.json 不存在' };

  let pages;
  try { pages = JSON.parse(pagesRaw); }
  catch (e) { return { success: false, reason: 'pages.json 格式错误' }; }
  if (!Array.isArray(pages)) {
    return { success: false, reason: 'pages.json 格式错误' };
  }

  const validPages = pages.filter(function (p) {
    const path = String(p.path || '').replace(/^\//, '');
    return path && /^[a-zA-Z0-9_\-\.]+\.html?$/i.test(path);
  });

  const paths = validPages.map(function (p) {
    return String(p.path || '').replace(/^\//, '');
  });

  const htmls = await mapLimit(paths, CONCURRENCY, function (p) {
    return fetchRaw(token, p);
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
        author:   rec.author || null,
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

  const meta = await getFileMeta(token, BACKLINKS_FILE);
  await putFile(
    token,
    BACKLINKS_FILE,
    json,
    'Rebuild backlinks (' + Object.keys(result).length + ' targets)',
    meta ? meta.sha : null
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