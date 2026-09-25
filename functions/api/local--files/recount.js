// ==============================================================
// functions/api/local--files/recount.js
// POST /api/local--files/recount
// 重算所有图片的引用次数（仅站长）
// ==============================================================

import { getUserFromRequest, json } from '../../_lib/auth.js';
import { getInstallationToken } from '../../_lib/github.js';
import { recountAll } from '../../_lib/local-files.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);
  if (!user.is_owner) return json({ error: '仅站长可操作' }, 403);

  try {
    const token = await getInstallationToken(env);
    const result = await recountAll(env, token);

    // 失效列表缓存
    try {
      const cache = caches.default;
      const cacheKey = new Request(new URL('/api/local--files', request.url).toString(), { method: 'GET' });
      await cache.delete(cacheKey);
    } catch (e) {}

    return json({ success: true, files: result.files, total: result.total });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}