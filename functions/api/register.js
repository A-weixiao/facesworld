// ==============================================================
// functions/api/register.js
// 注册功能 · 暂时关闭
// 需要恢复时，把下面 DISABLED 改成 false
// ==============================================================

/* ==============================================================
   注册功能开关
   ⚠️ 需要恢复注册时，把 true 改成 false
   ============================================================== */
const DISABLED = true;

import {
  json, makeSetCookie, randomHex, hashPassword,
  validateUsername, validatePassword,
  createSession, SESSION_DAYS
} from '../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  if (DISABLED) {
    return json({ error: '注册功能暂时关闭' }, 403);
  }

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const username = (body.username || '').trim();
  const password = body.password || '';

  const uErr = validateUsername(username);
  if (uErr) return json({ error: uErr }, 400);
  const pErr = validatePassword(password);
  if (pErr) return json({ error: pErr }, 400);

  const exist = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first();
  if (exist) return json({ error: '用户名已被占用' }, 409);

  const salt = randomHex(16);
  const hash = await hashPassword(password, salt);
  const now = new Date().toISOString();

  const result = await env.DB.prepare(
    'INSERT INTO users (username, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?)'
  ).bind(username, hash, salt, now).run();

  if (!result.success) return json({ error: '注册失败，请稍后重试' }, 500);

  const userId = result.meta.last_row_id;
  const token = await createSession(env, userId);

  return json(
    { user: { id: userId, username: username } },
    200,
    { 'Set-Cookie': makeSetCookie('sid', token, SESSION_DAYS * 24 * 3600) }
  );
}