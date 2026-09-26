// ==============================================================
// functions/api/pages.js
// GET /api/pages                → 全量
// GET /api/pages?tag=区域        → 按 tag 过滤
// GET /api/pages?path=/x.html    → 单条
//
// 读 D1，不再读 pages.json（已降级为镜像文件）
// Cache-Control: 30 秒
// ==============================================================

import { json } from '../_lib/auth.js';
import { listPages, getPage } from '../_lib/pages.js';

const CACHE_TTL = 30;

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const pathParam = url.searchParams.get('path');
  const tag = url.searchParams.get('tag');

  //  Cache API 句柄 —— 单条和全量查询都用它，必须在所有分支之前定义
  const cache = caches.default;

  // ---- 单条查询（也走缓存）----
  if (pathParam) {
    const p = String(pathParam).trim().replace(/^\//, '');
    if (!/^[a-zA-Z0-9_\-\.]+\.html?$/i.test(p)) {
      return json({ error: '路径不合法' }, 400);
    }

    const singleKey = new Request(
      new URL('/api/pages?path=' + p, request.url).toString(),
      { method: 'GET' }
    );

    try {
      const cached = await cache.match(singleKey);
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
      //  只吞"缓存读失败"—— 任何 ReferenceError 之类的编程错误应该暴露
      console.warn('[api/pages] cache.match 失败:', e.message);
    }

    try {
      const rec = await getPage(env, p);
      const response = new Response(JSON.stringify({ page: rec }), {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=' + CACHE_TTL,
          'X-Cache': 'MISS'
        }
      });
      try {
        context.waitUntil(cache.put(singleKey, response.clone()));
      } catch (e) {
        console.warn('[api/pages] cache.put 失败:', e.message);
      }
      return response;
    } catch (e) {
      return json({ error: e.message || String(e) }, 500);
    }
  }

  // ---- 全量 / 按 tag 过滤（走 Cache API）----
  const cacheUrl = '/api/pages' + (tag ? '?tag=' + encodeURIComponent(tag) : '');
  const cacheKey = new Request(new URL(cacheUrl, request.url).toString(), {
    method: 'GET'
  });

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

  let pages;
  try {
    pages = await listPages(env);
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }

  if (tag) {
    pages = pages.filter(function (p) {
      return Array.isArray(p.tags) && p.tags.indexOf(tag) !== -1;
    });
  }

  const response = new Response(JSON.stringify({ pages: pages }), {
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