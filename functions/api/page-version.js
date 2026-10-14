// GET /api/page-version?path=/xxx.html
// 返回页面文件的 GitHub sha —— 用于前端检测页面是否被更新。
// Cache 20 秒，避免高频请求打爆 GitHub API。

import { json } from '../_lib/auth.js';
import { getInstallationToken, getFileMeta } from '../_lib/github.js';

const CACHE_TTL = 20;

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = (url.searchParams.get('path') || '').trim().replace(/^\//, '');

  if (!/^(drafts\/|sandbox\/)?[a-zA-Z0-9_\-\.]+\.html?$/i.test(path)) {
    return json({ error: '路径不合法' }, 400);
  }

  const cache = caches.default;
  const cacheKey = new Request(
    new URL('/api/page-version?path=' + path, request.url).toString(),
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
    console.warn('[page-version] cache.match 失败:', e.message);
  }

  try {
    const token = await getInstallationToken(env);
    const meta = await getFileMeta(token, path);

    if (!meta || !meta.sha) {
      return json({ error: '页面不存在' }, 404);
    }

    const body = JSON.stringify({ sha: meta.sha });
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
      console.warn('[page-version] cache.put 失败:', e.message);
    }

    return response;
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}