// GET /api/pages              返回全部页面
// GET /api/pages?tag=区域      按 tag 过滤
// GET /api/pages?path=/x      查询单条
// 权限：公开
// Cache: 30 秒
//
// 数据源为 D1。pages.json 已降级为镜像文件，不参与读取。

import { json } from '../_lib/auth.js';
import { listPages, getPage } from '../_lib/pages.js';
import { cachedJson } from '../_lib/cache.js';
import { isValidPagePath } from '../_lib/util.js';

const CACHE_TTL = 30;

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const pathParam = url.searchParams.get('path');
  const tag = url.searchParams.get('tag');
  if (tag) {
    // 如果带了 tag，只返回这个 tag 的数据
    const { results } = await env.DB.prepare('SELECT * FROM pages WHERE tags LIKE ?')
      .bind(`%"${tag}"%`)
      .all();
    return json({ pages: results });
  }

  // 单条查询
  if (pathParam) {
    const p = String(pathParam).trim().replace(/^\//, '');
    if (!isValidPagePath(p)) {
      return json({ error: '路径不合法' }, 400);
    }
    return cachedJson(context, '/api/pages?path=' + p, CACHE_TTL, async () => {
      const rec = await getPage(env, p);
      return { page: rec };
    });
  }

  // 全量查询或按标签过滤
  const cacheKey = '/api/pages' + (tag ? '?tag=' + encodeURIComponent(tag) : '');
  return cachedJson(context, cacheKey, CACHE_TTL, async () => {
    let pages = await listPages(env);
    if (tag) {
      pages = pages.filter((p) => Array.isArray(p.tags) && p.tags.indexOf(tag) !== -1);
    }
    return { pages };
  });
}
