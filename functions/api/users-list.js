// ==============================================================
// functions/api/users-list.js
// GET /api/users-list
// 列出所有用户（公开信息，不含密码哈希等）
// Cache 60 秒
// ==============================================================

import { json } from '../_lib/auth.js';

const CACHE_TTL = 60;

export async function onRequestGet(context) {
  const { request, env } = context;

  const cache = caches.default;
  const cacheKey = new Request(
    new URL('/api/users-list', request.url).toString(),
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
    console.warn('[users-list] cache.match 失败:', e.message);
  }

  try {
    const res = await env.DB.prepare(
      'SELECT id, username, bio, avatar_url, is_owner, is_admin, former_owner, created_at ' +
      'FROM users ORDER BY created_at DESC'
    ).all();

    const users = (res.results || []).map(function (u) {
      return {
        id: u.id,
        username: u.username,
        bio: u.bio || '',
        avatar_url: u.avatar_url || null,
        is_owner: !!u.is_owner,
        is_admin: !!u.is_admin,
        former_owner: !!u.former_owner,
        created_at: u.created_at || ''
      };
    });

    const response = new Response(JSON.stringify({ users: users }), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=' + CACHE_TTL,
        'X-Cache': 'MISS'
      }
    });

    try {
      context.waitUntil(cache.put(cacheKey, response.clone()));
    } catch (e) {
      console.warn('[users-list] cache.put 失败:', e.message);
    }

    return response;
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}