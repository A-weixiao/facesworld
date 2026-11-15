import { json } from '../_lib/auth.js';
import { cachedJson } from '../_lib/cache.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim().toLowerCase();

  if (!q) return json({ results: [] });

  // 使用边缘缓存，同样的搜索词 60 秒内不重复查库
  const cacheKey = '/api/search?q=' + encodeURIComponent(q);
  return cachedJson(context, cacheKey, 60, async () => {
    // SQL 模糊查询，同时匹配标题和标签
    const { results } = await env.DB.prepare(
      'SELECT path, title, tags FROM pages WHERE LOWER(title) LIKE ? OR LOWER(tags) LIKE ? ORDER BY date DESC LIMIT 50',
    )
      .bind(`%${q}%`, `%${q}%`)
      .all();

    return { results: results || [] };
  });
}
