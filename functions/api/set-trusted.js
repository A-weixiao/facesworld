// ==============================================================
// functions/api/set-trusted.js
// POST /api/set-trusted   body: { targetId, trusted: true|false }
// 仅站长可调用
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);
  if (!user.is_owner) return json({ error: '只有站长可以操作' }, 403);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const targetId = Number(body.targetId);
  const trusted = !!body.trusted;

  if (!Number.isFinite(targetId) || targetId <= 0 || targetId !== Math.floor(targetId)) {
    return json({ error: '用户 ID 不正确' }, 400);
  }
  if (targetId === user.id) {
    return json({ error: '不能对自己操作' }, 400);
  }

  const target = await env.DB.prepare(
    'SELECT id, username, is_owner FROM users WHERE id = ?'
  ).bind(targetId).first();
  if (!target) return json({ error: '用户不存在' }, 404);
  if (target.is_owner) return json({ error: '不能对站长操作' }, 403);

  try {
    await env.DB.prepare(
      'UPDATE users SET trusted = ? WHERE id = ?'
    ).bind(trusted ? 1 : 0, targetId).run();

    return json({ success: true, trusted: trusted });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}