// GET /api/page              返回全部页面
// GET /api/page?tag=区域      按 tag 过滤
// GET /api/page?path=/x      查询单条
// 权限：公开
// Cache: 30 秒
//
// 数据源为 D1。pages.json 已降级为镜像文件，不参与读取。

import { json } from '../../_lib/auth.js';
import { listPages, getPage } from '../../_lib/pages.js';
import { cachedJson } from '../../_lib/cache.js';
import { isValidPagePath, isIterationPath } from '../../_lib/util.js';

const CACHE_TTL = 30;

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const pathParam = url.searchParams.get('path');
  const tag = url.searchParams.get('tag');
  const includeParts = url.searchParams.get('includeParts') === '1';

  // 单条查询
  if (pathParam) {
    const p = String(pathParam).trim().replace(/^\//, '');
    if (!isValidPagePath(p)) {
      return json({ error: '路径不合法' }, 400);
    }
    // 缓存键要编码。
    //
    // isValidPagePath 目前已经拒绝了 ? / # / 空格 / ..，所以这里编码不是
    // 为了挡住当下的攻击面 —— 而是不让"安全"依赖在校验规则的字面量上。
    // 缓存键由 new URL(key, …) 生成，未编码的 ? 会开启新查询串、# 会变成
    // fragment，两者都会让不同的 path 落到同一条缓存上。一旦将来放宽校验
    // （比如允许子目录、允许空格），这里就会变成串号。
    const cacheKey = '/api/page?path=' + encodeURIComponent(p);
    return cachedJson(context, cacheKey, CACHE_TTL, async () => {
      const rec = await getPage(env, p);
      return { page: rec };
    });
  }

  // 列表查询（可带 tag 过滤）
  //
  // 默认排除迭代页（xxx-partN.html）。
  //
  // 原因：迭代页与主页面共用标签，如果列表里三条都出现，一篇文章会被
  // 显示成三个条目。读者应该从主页面进入，再靠页面上的迭代导航翻页。
  //
  // 需要拿到全部（比如前端要在同一篇里渲染所有 part）时，传
  // includeParts=1 显式要求。
  const cacheKey =
    '/api/page' +
    (tag ? '?tag=' + encodeURIComponent(tag) : '') +
    (includeParts ? '&parts=1' : '');

  return cachedJson(context, cacheKey, CACHE_TTL, async () => {
    let pages = await listPages(env);

    if (tag) {
      pages = pages.filter((p) => Array.isArray(p.tags) && p.tags.indexOf(tag) !== -1);
    }

    if (!includeParts) {
      pages = pages.filter((p) => !isIterationPath(String(p.path || '')));
    }

    return { pages };
  });
}
