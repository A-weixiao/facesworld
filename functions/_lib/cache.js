// 通用 API 缓存逻辑
// 封装了 caches.default 的 match 和 put，并处理了异常兜底

import { json } from './auth.js';

export async function cachedJson(context, key, ttl, producer, options) {
  const { request, waitUntil } = context;
  const cache = caches.default;
  const cacheUrl = new URL(key, request.url).toString();
  const cacheKey = new Request(cacheUrl, { method: 'GET' });

  const cacheControl = (options && options.cacheControl) || 'public';
  const cacheHeader = `${cacheControl}, max-age=${ttl}`;

  // 1. 尝试读缓存
  try {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return new Response(await cached.text(), {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': cacheHeader,
          'X-Cache': 'HIT'
        }
      });
    }
  } catch (e) {
    console.warn(`[cache] match 失败 (${key}):`, e.message);
  }

  // 2. 执行生产逻辑
  let bodyData;
  try {
    bodyData = await producer();
  } catch (e) {
    // 如果生产逻辑（查 D1 或 GitHub）失败，返回标准的 JSON 错误
    // 这样前端 fetch().then(r => r.json()) 不会因为拿到 HTML 报错
    console.error(`[cache] producer 失败 (${key}):`, e);
    return json({ error: e.message || '服务器内部错误' }, 500);
  }

  // 3. 构造响应
  const response = new Response(JSON.stringify(bodyData), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheHeader,
      'X-Cache': 'MISS'
    }
  });

  // 4. 写入缓存（不阻塞响应）
  if (waitUntil) {
    try {
      waitUntil(cache.put(cacheKey, response.clone()));
    } catch (e) {
      console.warn(`[cache] put 失败 (${key}):`, e.message);
    }
  }

  return response;
}