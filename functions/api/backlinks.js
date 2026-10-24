// GET /api/backlinks?path=/xxx.html
// 权限：公开
// Cache: 30 秒
//
// 读取预计算的 backlinks.json，按 authorId 查询 D1 获取最新用户名。
// 反链数据在页面变更时由 publish-draft / rename-page / move-page /
// delete-page 异步重建，本接口不触发重算。
//
// 路径校验使用 isValidPagePath，覆盖根目录与所有子站前缀下的页面。
// 反链仅对正式页面有意义，草稿不参与反链计算。

import { json } from '../_lib/auth.js';
import { getInstallationToken, getFileRaw } from '../_lib/github.js';
import { cachedJson } from '../_lib/cache.js';
import { isValidPagePath } from '../_lib/util.js';

const CACHE_TTL = 30;

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const target = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  if (!isValidPagePath(target)) return json({ error: '路径不合法' }, 400);

  const fullTarget = '/' + target;
  const cacheKey = '/api/backlinks?path=' + target;

  return cachedJson(context, cacheKey, CACHE_TTL, async () => {
    let rawList = [];
    try {
      const token = await getInstallationToken(env);
      const raw = await getFileRaw(token, 'json/backlinks.json');
      if (raw) {
        let data = JSON.parse(raw);
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          const list = data[fullTarget];
          if (Array.isArray(list)) rawList = list;
        }
      }
    } catch (e) {
      throw new Error(e.message || String(e));
    }

    const authorIds = [];
    const seen = {};
    rawList.forEach(function(item) {
      const id = item && item.authorId;
      if (id != null && !seen[id]) { seen[id] = 1; authorIds.push(id); }
    });

    const usernameMap = {};
    if (authorIds.length > 0) {
      try {
        const placeholders = authorIds.map(() => '?').join(',');
        const res = await env.DB.prepare(
          'SELECT id, username FROM users WHERE id IN (' + placeholders + ')'
        ).bind(...authorIds).all();
        (res.results || []).forEach(function(u) { usernameMap[u.id] = u.username; });
      } catch (e) {}
    }

    const backlinks = rawList.map(function(item) {
      if (!item) return null;
      const id = (item.authorId != null) ? item.authorId : null;
      const authorName = (id != null && usernameMap[id]) ? usernameMap[id] : null;
      const authorDeleted = (id != null && !authorName);
      return { path: item.path, title: item.title, author: authorName, authorId: id, authorDeleted };
    }).filter(x => x);

    return { backlinks };
  });
}