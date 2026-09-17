// ==============================================================
// functions/api/set-admin.js
// POST /api/set-admin   body: { username, admin: true|false }
// 仅站长可调用，设置/取消其他用户的管理员权限
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  // 检查调用者是否站长
  const caller = await env.DB.prepare(
    'SELECT is_owner FROM users WHERE id = ?'
  ).bind(user.id).first();
  if (!caller || !caller.is_owner) {
    return json({ error: '只有站长可以管理管理员' }, 403);
  }

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const targetUsername = (body.username || '').trim();
  const admin = !!body.admin;

  if (!targetUsername) return json({ error: '缺少目标用户名' }, 400);

  const target = await env.DB.prepare(
    'SELECT id, is_owner FROM users WHERE username = ?'
  ).bind(targetUsername).first();

  if (!target) return json({ error: '用户不存在' }, 404);
  if (target.is_owner) {
    return json({ error: '不能修改站长的权限' }, 400);
  }

  try {
    await env.DB.prepare(
      'UPDATE users SET is_admin = ? WHERE id = ?'
    ).bind(admin ? 1 : 0, target.id).run();
  } catch (e) {
    return json({ error: '更新失败：' + e.message }, 500);
  }

  return json({ success: true, username: targetUsername, is_admin: admin });
}