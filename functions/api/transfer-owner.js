// ==============================================================
// functions/api/transfer-owner.js
// POST /api/transfer-owner   body: { username, password }
// 站长把身份转给别人；原站长变成旧站长（former_owner = 1）
// 需求方强制多重确认：需要密码验证
// ==============================================================

import {
  getUserFromRequest, json, hashPassword
} from '../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  // 调用者必须是现任站长
  const caller = await env.DB.prepare(
    'SELECT is_owner, password_hash, password_salt FROM users WHERE id = ?'
  ).bind(user.id).first();
  if (!caller || !caller.is_owner) {
    return json({ error: '只有站长可以接替身份' }, 403);
  }

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const targetUsername = (body.username || '').trim();
  const password = body.password || '';

  if (!targetUsername) return json({ error: '缺少目标用户名' }, 400);
  if (!password) return json({ error: '请输入密码' }, 400);

  // 密码验证
  const hash = await hashPassword(password, caller.password_salt);
  if (hash !== caller.password_hash) {
    return json({ error: '密码错误' }, 401);
  }

  const target = await env.DB.prepare(
    'SELECT id, is_owner FROM users WHERE username = ?'
  ).bind(targetUsername).first();

  if (!target) return json({ error: '用户不存在' }, 404);
  if (target.is_owner) return json({ error: '对方已经是站长' }, 400);
  if (target.id === user.id) return json({ error: '不能接替给自己' }, 400);

  try {
    // ★ 用 batch 保证两条 UPDATE 在同一事务里执行
    await env.DB.batch([
      env.DB.prepare(
        'UPDATE users SET is_owner = 1, former_owner = 0, is_admin = 0 WHERE id = ?'
      ).bind(target.id),
      env.DB.prepare(
        'UPDATE users SET is_owner = 0, former_owner = 1, is_admin = 1 WHERE id = ?'
      ).bind(user.id)
    ]);
  } catch (e) {
    return json({ error: '接替失败：' + e.message }, 500);
  }

  return json({
    success: true,
    newOwner: targetUsername,
    formerOwner: user.username
  });
}