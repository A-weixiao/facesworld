// POST /api/rebuild-backlinks —— 手动触发全量反链重算（仅站长）
// 用途：直接在 GitHub 改了 HTML 但索引没动时的兜底

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken } from '../_lib/github.js';
import { rebuildBacklinks } from '../_lib/backlinks.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const caller = await env.DB.prepare(
    'SELECT is_owner FROM users WHERE id = ?'
  ).bind(user.id).first();
  if (!caller || !caller.is_owner) {
    return json({ error: '只有站长可以触发重算' }, 403);
  }

  try {
    const token = await getInstallationToken(env);
    const result = await rebuildBacklinks(token, env);
    return json(result);
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}