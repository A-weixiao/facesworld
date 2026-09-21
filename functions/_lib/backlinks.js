// ==============================================================
// functions/_lib/backlinks.js
// 反链预计算：全量扫描所有根目录 HTML，生成 backlinks.json
//
//  用 raw.githubusercontent.com 拉文件 —— 不计入 GitHub API 配额。
//  代价是 CDN 有秒级缓存延迟，对反链这种"参考性"数据可接受。
// ==============================================================

import {
  getFileRaw, getFileMeta, putFile
} from './github.js';

const OWNER  = 'A-weixiao';
const REPO   = 'facesworld';
const BRANCH = 'main';

const PAGES_FILE     = 'pages.json';
const BACKLINKS_FILE = 'backlinks.json';

// 并发上限
const CONCURRENCY = 10;

// 匹配 href="/xxx.html" / href='/xxx.html' / href="xxx.html"
// 也允许 href 与 = 之间有空白
const LINK_RE = /href\s*=\s*["']\/?([a-zA-Z0-9_\-\.]+\.html?)(?:[#?][^"']*)?["']/gi;

async function fetchRaw(path) {
  const url = 'https://raw.githubusercontent.com/' +
              OWNER + '/' + REPO + '/' + BRANCH + '/' + path;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'facesworld-site' }
    });
    if (!res.ok) return null;
    return res.text();
  } catch (e) {
    return null;
  }
}

// 限制并发数的 map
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
      }
    })());
  }
  await Promise.all(workers);
  return results;
}

// 剥离 HTML 注释（避免注释里的链接被误算）
function stripComments(html) {
  return String(html).replace(/<!--[\s\S]*?-->/g, '');
}

// ============================================================
// 全量重算反链
// ============================================================
export async function rebuildBacklinks(token) {
  const pagesRaw = await getFileRaw(token, PAGES_FILE);
  if (!pagesRaw) return { success: false, reason: 'pages.json 不存在' };

  let pages;
  try { pages = JSON.parse(pagesRaw); }
  catch (e) { return { success: false, reason: 'pages.json 格式错误' }; }
  if (!Array.isArray(pages)) {
    return { success: false, reason: 'pages.json 格式错误' };
  }

  // 只保留根目录 .html（跳过子目录、非 HTML）
  const validPages = pages.filter(function (p) {
    const path = String(p.path || '').replace(/^\//, '');
    return path && /^[a-zA-Z0-9_\-\.]+\.html?$/i.test(path);
  });

  const paths = validPages.map(function (p) {
    return String(p.path || '').replace(/^\//, '');
  });

  // 并发拉全部页面内容
  const htmls = await mapLimit(paths, CONCURRENCY, fetchRaw);

  // 反链表：target（不带斜杠）→ 源页面记录数组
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
      if (target === src) continue;        // 自链忽略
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

  // 组装 JSON：只保留真正有反链的路径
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
      samplePaths: paths.slice(0, 3)
    }
  };
}