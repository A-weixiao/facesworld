// GET /api/search/backlinks?path=/xxx.html
// 权限：公开
// Cache: 30 秒
//
// 读取预计算的 backlinks.json，按 authorId 查询 D1 获取最新用户名。
// 反链数据在页面变更时由 publish-draft / rename-page / move-page /
// delete-page 异步重建，本接口不触发重算。
//
// 路径校验使用 isValidPagePath，覆盖根目录与所有子站前缀下的页面。
// 反链仅对正式页面有意义，草稿不参与反链计算。

import { json } from '../../_lib/auth.js';
import { cachedJson } from '../../_lib/cache.js';
import { isValidPagePath } from '../../_lib/util.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const targetPath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');

  if (!isValidPagePath(targetPath)) return json({ error: '路径不合法' }, 400);
  const fullTarget = '/' + targetPath;

  return cachedJson(context, '/api/search/backlinks?path=' + targetPath, 60, async () => {
    // 查数据库：谁链到了我？
    const { results } = await env.DB.prepare(
      'SELECT l.source AS path, p.title, p.author, p.author_id ' +
        'FROM page_links l ' +
        'LEFT JOIN pages p ON p.path = l.source ' +
        'WHERE l.target = ? LIMIT 100',
    )
      .bind(fullTarget)
      .all();

    const backlinks = (results || []).map((r) => ({
      path: r.path,
      title: r.title || r.path,
      author: r.author || '未知',
      authorId: r.author_id || null,
      authorDeleted: !r.author_id,
    }));

    return { backlinks };
  });
}
