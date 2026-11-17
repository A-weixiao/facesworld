// GET /sitemap.xml
// 用途：输出全站页面列表，供搜索引擎抓取。
//
// 为什么用 Functions 动态生成而非静态文件：页面列表在 D1 里，随发布与
// 删除变化，静态 sitemap 会过期。
//
// 缓存策略：直接写 Cache-Control 让 Cloudflare 边缘缓存 1 小时。
// 不套用 _lib/cache.js 的 cachedJson——那个会把响应强制 JSON 序列化，
// 而这里要的是 XML。

import { json } from './_lib/auth.js';

const CACHE_SECONDS = 3600;

export async function onRequestGet(context) {
  const { request, env } = context;
  const origin = new URL(request.url).origin;

  const cache = caches.default;
  // 缓存键用固定路径，避免不同查询串各存一份
  const cacheKey = new Request(origin + '/sitemap.xml', { method: 'GET' });

  try {
    const hit = await cache.match(cacheKey);
    if (hit) {
      return new Response(hit.body, {
        headers: {
          'Content-Type': 'application/xml; charset=utf-8',
          'Cache-Control': `public, max-age=${CACHE_SECONDS}`,
          'X-Cache': 'HIT',
        },
      });
    }
  } catch (e) {
    console.warn('[sitemap] 读缓存失败:', e && e.message);
  }

  let rows = [];
  try {
    const { results } = await env.DB.prepare(
      'SELECT path, date FROM pages ORDER BY date DESC',
    ).all();
    rows = results || [];
  } catch (e) {
    console.warn('[sitemap] 读取页面列表失败:', e && e.message);
  }

  // 站内固定入口：这些未必在 pages 表里，但对搜索引擎有价值
  const STATIC_PATHS = [
    '/',
    '/regions.html',
    '/entities.html',
    '/objects.html',
    '/legends.html',
    '/documents.html',
    '/themes.html',
    '/timeline.html',
    '/tutorial.html',
  ];

  const seen = new Set();
  const urls = [];

  function add(path, lastmod) {
    const raw = String(path || '').trim();
    if (!raw) return;

    // 项目用 _redirects 把 .html 收敛到无后缀地址，
    // sitemap 里应给出最终可访问的那个形式。
    const canonical = raw === '/' ? '/' : raw.replace(/\.html?$/i, '');
    if (seen.has(canonical)) return;
    seen.add(canonical);

    let lastmodXml = '';
    if (lastmod) {
      const m = String(lastmod).match(/^(\d{4}-\d{2}-\d{2})/);
      if (m) lastmodXml = '\n    <lastmod>' + m[1] + '</lastmod>';
    }

    urls.push(
      '  <url>\n' +
        '    <loc>' +
        xmlEscape(origin + canonical) +
        '</loc>' +
        lastmodXml +
        '\n  </url>',
    );
  }

  for (const s of STATIC_PATHS) add(s, null);
  for (const r of rows) add(r.path, r.date);

  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.join('\n') +
    '\n</urlset>\n';

  const resp = new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': `public, max-age=${CACHE_SECONDS}`,
    },
  });

  // 异步写缓存，不阻塞响应
  if (context.waitUntil) {
    context.waitUntil(cache.put(cacheKey, resp.clone()).catch(function () {}));
  }

  return resp;
}

function xmlEscape(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
