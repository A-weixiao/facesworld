// ==============================================================
// functions/api/backlinks.js
// GET /api/backlinks?path=/xxx.html
// 读预计算好的 backlinks.json，Cache 60s
// ==============================================================

import { json } from '../_lib/auth.js';
import { getInstallationToken, getFileRaw } from '../_lib/github.js';

const CACHE_TTL = 60;
const BACKLINKS_FILE = 'backlinks.json';

function isValidPath(p) {
  return /^[a-zA-Z0-9_\-\.]+\.html?$/.test(p);
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const target = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  if (!isValidPath(target)) return json({ error: '路径不合法' }, 400);

  const fullTarget = '/' + target;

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

  let backlinks = [];
  try {
    const token = await getInstallationToken(env);
    const raw = await getFileRaw(token, BACKLINKS_FILE);
    if (raw) {
      let data;
      try { data = JSON.parse(raw); }
      catch (e) { data = null; }
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        const list = data[fullTarget];
        if (Array.isArray(list)) backlinks = list;
      }
    }
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }

  const response = new Response(JSON.stringify({ backlinks: backlinks }), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=' + CACHE_TTL,
      'X-Cache': 'MISS'
    }
  });

  try { context.waitUntil(cache.put(cacheKey, response.clone())); } catch (e) {}

  return response;
}