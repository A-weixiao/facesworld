// ==============================================================
// functions/api/change-password.js
// POST /api/change-password   body: { oldPassword, newPassword }
// ==============================================================

import {
  getUserFromRequest, json, hashPassword, randomHex, validatePassword
} from '../_lib/auth.js';
import { checkRateLimit } from '../_lib/ratelimit.js';

const rl = await checkRateLimit(env, 'chuname:' + user.id, 24 * 60 * 60 * 1000, 2);
if (!rl.ok) {
  return json({ error: '改用户名过于频繁，请稍后再试' }, 429);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  //  限流：按用户，1 小时 5 次
  const rl = await checkRateLimit(env, 'chpwd:' + user.id, 60 * 60 * 1000, 5);
  if (!rl.ok) {
    return json({ error: '操作过于频繁，请 1 小时后再试' }, 429);
  }

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const oldPassword = body.oldPassword || '';
  const newPassword = body.newPassword || '';

  if (!oldPassword) return json({ error: '请输入当前密码' }, 400);
  if (!newPassword) return json({ error: '请输入新密码' }, 400);
  if (oldPassword === newPassword) {
    return json({ error: '新密码不能和旧密码相同' }, 400);
  }

  const pErr = validatePassword(newPassword);
  if (pErr) return json({ error: pErr }, 400);

  try {
    const row = await env.DB.prepare(
      'SELECT password_hash, password_salt FROM users WHERE id = ?'
    ).bind(user.id).first();
    if (!row) return json({ error: '用户不存在' }, 404);

    const oldHash = await hashPassword(oldPassword, row.password_salt);
    if (oldHash !== row.password_hash) {
      return json({ error: '当前密码错误' }, 401);
    }

    const newSalt = randomHex(16);
    const newHash = await hashPassword(newPassword, newSalt);

    await env.DB.prepare(
      'UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?'
    ).bind(newHash, newSalt, user.id).run();

    return json({ success: true });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}