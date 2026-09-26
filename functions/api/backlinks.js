// ==============================================================
// functions/api/backlinks.js
// GET /api/backlinks?path=/xxx.html
// 读预计算好的 backlinks.json，按 authorId 查 D1 拿最新用户名，Cache 30s
// ==============================================================

import { json } from '../_lib/auth.js';
import { getInstallationToken, getFileRaw } from '../_lib/github.js';

const CACHE_TTL = 30;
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
  } catch (e) {
    console.warn('[api/backlinks] cache.match 失败:', e.message);
  }

  // ---- 读 backlinks.json ----
  let rawList = [];
  try {
    const token = await getInstallationToken(env);
    const raw = await getFileRaw(token, BACKLINKS_FILE);
    if (raw) {
      let data;
      try { data = JSON.parse(raw); }
      catch (e) { data = null; }
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        const list = data[fullTarget];
        if (Array.isArray(list)) rawList = list;
      }
    }
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }

  // ---- 按 authorId 查当前用户名 ----
  var authorIds = [];
  var seen = {};
  rawList.forEach(function (item) {
    var id = item && item.authorId;
    if (id != null && !seen[id]) {
      seen[id] = 1;
      authorIds.push(id);
    }
  });

  var usernameMap = {};
  if (authorIds.length > 0) {
    try {
      var placeholders = authorIds.map(function () { return '?'; }).join(',');
      const res = await env.DB.prepare(
        'SELECT id, username FROM users WHERE id IN (' + placeholders + ')'
      ).bind(...authorIds).all();
      (res.results || []).forEach(function (u) {
        usernameMap[u.id] = u.username;
      });
    } catch (e) {
      console.warn('[backlinks] 查询用户名失败:', e.message);
    }
  }

  // ---- 组装响应 ----
  var backlinks = rawList.map(function (item) {
    if (!item) return null;

    var id = (item.authorId != null) ? item.authorId : null;
    var authorName = (id != null && usernameMap[id]) ? usernameMap[id] : null;
    //  authorId 存在但查不到用户名 → 用户已注销
    var authorDeleted = (id != null && !authorName);

    return {
      path: item.path,
      title: item.title,
      author: authorName,
      authorId: id,
      authorDeleted: authorDeleted
    };
  }).filter(function (x) { return x; });

  const response = new Response(JSON.stringify({ backlinks: backlinks }), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=' + CACHE_TTL,
      'X-Cache': 'MISS'
    }
  });

  try {
    context.waitUntil(cache.put(cacheKey, response.clone()));
  } catch (e) {
    console.warn('[api/backlinks] cache.put 失败:', e.message);
  }

  return response;
}