// POST /api/change-password  { oldPassword, newPassword }
// 权限：登录用户
// 限流：按用户，每小时 5 次

import {
  json,
  requireLogin,
  readJsonBody,
  hashPassword,
  randomHex,
  validatePassword,
} from '../_lib/auth.js';
import { checkRateLimit } from '../_lib/ratelimit.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const rl = await checkRateLimit(env, 'chpwd:' + user.id, 60 * 60 * 1000, 5);
  if (!rl.ok) {
    return json({ error: '操作过于频繁，请 1 小时后再试' }, 429);
  }

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const oldPassword = body.oldPassword || '';
  const newPassword = body.newPassword || '';

  if (!oldPassword) return json({ error: '请输入当前密码' }, 400);
  if (!newPassword) return json({ error: '请输入新密码' }, 400);
  if (oldPassword === newPassword) {
    return json({ error: '新密码不能和旧密码相同' }, 400);
  }

  const pErr = validatePassword(newPassword, user.username);
  if (pErr) return json({ error: pErr }, 400);

  try {
    const row = await env.DB.prepare('SELECT password_hash, password_salt FROM users WHERE id = ?')
      .bind(user.id)
      .first();
    if (!row) return json({ error: '用户不存在' }, 404);

    const oldHash = await hashPassword(oldPassword, row.password_salt);
    if (oldHash !== row.password_hash) {
      return json({ error: '当前密码错误' }, 401);
    }

    // 每次修改密码均重新生成盐，避免新密码与旧密码共享同一盐
    const newSalt = randomHex(16);
    const newHash = await hashPassword(newPassword, newSalt);

    await env.DB.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?')
      .bind(newHash, newSalt, user.id)
      .run();

    return json({ success: true });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

// Pages 兼容入口。
//
// 背景：本站在当前部署形态下，只导出 onRequestPost 的路由不会被注册
// （实测 POST 返回 404）；导出 onRequest 的路由正常。
//
// 因此统一用 onRequest 承接，直接转发给 onRequestPost。这里刻意不做
// 方法判断：此前加过"非 POST 返回 405"的分支，但 context.request.method
// 在该运行时下未能稳定取到，导致所有写请求被误判成 405（全站写操作
// 不可用）。直接转发则不存在这个风险——GET 进入处理器后会因请求体为空
// 返回 400，没有任何副作用。
export async function onRequest(context) {
  return onRequestPost(context);
}
