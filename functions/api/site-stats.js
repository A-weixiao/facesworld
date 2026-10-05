// GET /api/site-stats
// 返回首页展示的站点统计。Cache 60 秒。

import { json } from '../_lib/auth.js';

const CACHE_TTL = 60;

export async function onRequestGet(context) {
  const { request, env } = context;

  const cache = caches.default;
  const cacheKey = new Request(
    new URL('/api/site-stats', request.url).toString(),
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
    console.warn('[site-stats] cache.match 失败:', e.message);
  }

  try {
    const pagesRow = await env.DB.prepare(
      'SELECT COUNT(*) AS c FROM pages'
    ).first();
    const usersRow = await env.DB.prepare(
      'SELECT COUNT(*) AS c FROM users'
    ).first();
    const commentsRow = await env.DB.prepare(
      'SELECT COUNT(*) AS c FROM forum_comments'
    ).first();
    const themesRow = await env.DB.prepare(
      "SELECT COUNT(*) AS c FROM pages WHERE tags LIKE '%\"板式\"%'"
    ).first();

    const stats = {
      pages:    (pagesRow && pagesRow.c) || 0,
      users:    (usersRow && usersRow.c) || 0,
      comments: (commentsRow && commentsRow.c) || 0,
      themes:   (themesRow && themesRow.c) || 0
    };

    const body = JSON.stringify(stats);
    const response = new Response(body, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=' + CACHE_TTL,
        'X-Cache': 'MISS'
      }
    });

    try {
      context.waitUntil(cache.put(cacheKey, response.clone()));
    } catch (e) {
      console.warn('[site-stats] cache.put 失败:', e.message);
    }

    return response;
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}