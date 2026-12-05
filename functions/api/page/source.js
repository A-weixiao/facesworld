// GET /api/page/source?path=/xxx —— 返回页面源代码（纯文本，原样返回）
// 权限：公开
// Cache: 60 秒
//
// 使用 Cloudflare Cache API 缓存，而非 cachedJson 工具，因为本接口
// 返回 text/plain 而非 JSON。
//
// 路径校验使用 isValidPagePath，覆盖根目录与所有子站前缀下的页面。

import { getInstallationToken, getFileRaw } from '../../_lib/github.js';
import { isValidPagePath } from '../../_lib/util.js';

const CACHE_TTL = 60;

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const pagePath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');

  if (!isValidPagePath(pagePath)) {
    return new Response('非法路径', {
      status: 400,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }

  const cache = caches.default;
  const cacheKey = new Request(
    new URL('/api/page/source?path=' + pagePath, request.url).toString(),
    { method: 'GET' },
  );

  try {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return new Response(await cached.text(), {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'private, max-age=' + CACHE_TTL,
          'X-Cache': 'HIT',
        },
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
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }

    const response = new Response(content, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'private, max-age=' + CACHE_TTL,
        'X-Cache': 'MISS',
      },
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
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}
