// 通用 API 缓存
// 封装 caches.default 的 match 与 put，并处理异常兜底
//
// 用法：
//   return cachedJson(context, cacheKey, ttlSeconds, producer, options);
//
// producer 为异步函数，返回值将被 JSON 序列化后写入缓存。
// 异常时返回标准 JSON 错误，保证前端 fetch().then(r => r.json())
// 不会因收到 HTML 而失败。

import { json } from './auth.js';
import { safeErrorText } from './util.js';

export async function cachedJson(context, key, ttl, producer, options) {
  const { request, waitUntil } = context;
  const cache = caches.default;
  const cacheUrl = new URL(key, request.url).toString();
  const cacheKey = new Request(cacheUrl, { method: 'GET' });

  const cacheControl = (options && options.cacheControl) || 'public';
  const cacheHeader = `${cacheControl}, max-age=${ttl}`;

  // 1. 尝试读取缓存
  try {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return new Response(await cached.text(), {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': cacheHeader,
          'X-Cache': 'HIT',
        },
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
    // 原始错误进日志，不回给客户端 —— producer 里通常是 D1 查询，
    // 异常文本带着表名与列名（D1_ERROR: no such column: xxx）。
    console.error(`[cache] producer 失败 (${key}):`, e);
    return json({ error: safeErrorText(e) }, 500);
  }

  // 3. 构造响应
  const response = new Response(JSON.stringify(bodyData), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheHeader,
      'X-Cache': 'MISS',
    },
  });

  // 4. 异步写入缓存。写入失败不影响响应。
  if (waitUntil) {
    try {
      waitUntil(cache.put(cacheKey, response.clone()));
    } catch (e) {
      console.warn(`[cache] put 失败 (${key}):`, e.message);
    }
  }

  return response;
}
