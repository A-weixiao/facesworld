// ==============================================================
// functions/api/page-source.js
// GET /api/page-source?path=/xxx.html
// 返回页面源代码（纯文本，原样返回，不剥离任何注释）
// 加 Cloudflare Cache API 缓存 60 秒
// ==============================================================

import {
  getInstallationToken, getFileRaw
} from '../_lib/github.js';

const CACHE_TTL = 60;

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const pagePath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');

  if (!/^[a-zA-Z0-9_\-\.]+\.html?$/.test(pagePath)) {
    return new Response('非法路径', {
      status: 400,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }

  const cache = caches.default;
  const cacheKey = new Request(
    new URL('/api/page-source?path=' + pagePath, request.url).toString(),
    { method: 'GET' }
  );

  try {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return new Response(await cached.text(), {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'private, max-age=' + CACHE_TTL,
          'X-Cache': 'HIT'
        }
      });
    }
  } catch (e) {
    console.warn('[page-source] cache.match 失败:', e.message);
  }

  try {
    const token = await getInstallationToken(env);
    const content = await getFileRaw(token, pagePath);
    if (content === null) {
      return new Response('页面不存在', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }

    const response = new Response(content, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'private, max-age=' + CACHE_TTL,
        'X-Cache': 'MISS'
      }
    });

    try {
      context.waitUntil(cache.put(cacheKey, response.clone()));
    } catch (e) {
      console.warn('[page-source] cache.put 失败:', e.message);
    }

    return response;
  } catch (e) {
    return new Response('读取失败：' + e.message, {
      status: 500,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}