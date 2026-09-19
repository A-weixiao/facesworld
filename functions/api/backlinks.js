// ==============================================================
// functions/api/backlinks.js
// GET /api/backlinks?path=/xxx.html
// 返回所有链接到该页面的页面（站内反链），Cache 60s
// ==============================================================

import { json } from '../_lib/auth.js';
import { getInstallationToken, getFileRaw } from '../_lib/github.js';

const CACHE_TTL = 60;
const PAGES_FILE = 'pages.json';

function isValidPath(p) {
  return /^[a-zA-Z0-9_\-\.]+\.html?$/.test(p);
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 匹配 "target" / 'target' / "/target" / '/target'，后接可选 #… / ?…
// 用引号做边界，避免 /sub/target.html 被误判
function makeBacklinkRe(target) {
  var e = escapeRe(target);
  return new RegExp('["\']/?' + e + '(?:[#?][^"\']*)?["\']', 'i');
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const target = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  if (!isValidPath(target)) return json({ error: '路径不合法' }, 400);

  const cache = caches.default;
  const cacheKey = new Request(
    new URL('/api/backlinks?path=' + target, request.url).toString(),
    { method: 'GET' }
  );

  try {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return new Response(await cached.text(), {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=' + CACHE_TTL,
          'X-Cache': 'HIT'
        }
      });
    }
  } catch (e) {}

  try {
    const token = await getInstallationToken(env);

    const pagesRaw = await getFileRaw(token, PAGES_FILE);
    if (!pagesRaw) return json({ backlinks: [] });

    let pages;
    try { pages = JSON.parse(pagesRaw); }
    catch (e) { return json({ error: 'pages.json 格式错误' }, 500); }
    if (!Array.isArray(pages)) return json({ error: 'pages.json 格式错误' }, 500);

    const re = makeBacklinkRe(target);

    const results = await Promise.all(pages.map(async function (p) {
      const pPath = String(p.path || '').replace(/^\//, '');
      if (!pPath || pPath === target) return null;
      if (!/\.html?$/i.test(pPath)) return null;
      try {
        const html = await getFileRaw(token, pPath);
        if (!html) return null;
        if (re.test(html)) {
          return {
            path: p.path,
            title: p.title || p.path,
            author: p.author || null,
            authorId: (p.authorId != null) ? p.authorId : null
          };
        }
        return null;
      } catch (e) {
        return null;
      }
    }));

    const backlinks = results.filter(function (x) { return x; });

    const response = new Response(JSON.stringify({ backlinks: backlinks }), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=' + CACHE_TTL,
        'X-Cache': 'MISS'
      }
    });

    try { context.waitUntil(cache.put(cacheKey, response.clone())); } catch (e) {}

    return response;
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}