import {
  json, makeSetCookie, hashPassword, createSession, SESSION_DAYS
} from '../_lib/auth.js';

import {
  json, makeSetCookie, hashPassword, createSession, SESSION_DAYS
} from '../_lib/auth.js';

// 用户不存在时用的假盐，用来消除时间差（防用户名枚举）
const DUMMY_SALT = '00000000000000000000000000000000';  // 32 hex = 16 bytes

export async function onRequestPost(context) {
  const { request, env } = context;

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const username = (body.username || '').trim();
  const password = body.password || '';

  if (!username || !password) {
    return json({ error: '请填写用户名和密码' }, 400);
  }

  const user = await env.DB.prepare(
    'SELECT id, username, password_hash, password_salt FROM users WHERE username = ?'
  ).bind(username).first();

  // ★ 用户不存在时也跑一次假 PBKDF2，消除时间差（防用户名枚举）

  if (!user) {
    try { await hashPassword(password, DUMMY_SALT); } catch (e) {}
    return json({ error: '用户名或密码错误' }, 401);
  }

  const hash = await hashPassword(password, user.password_salt);
  if (hash !== user.password_hash) {
    return json({ error: '用户名或密码错误' }, 401);
  }

  const token = await createSession(env, user.id);

  // ★ 返回完整字段，避免登录后前端状态不完整
  const full = await env.DB.prepare(
    'SELECT id, username, bio, avatar_url, is_admin, is_owner, former_owner, created_at FROM users WHERE id = ?'
  ).bind(user.id).first();

  return json(
    {
      user: {
        id: full.id,
        username: full.username,
        bio: full.bio || '啥也木有',
        avatar_url: full.avatar_url,
        is_admin: !!full.is_admin,
        is_owner: !!full.is_owner,
        former_owner: !!full.former_owner,
        created_at: full.created_at
      }
    },
    200,
    { 'Set-Cookie': makeSetCookie('sid', token, SESSION_DAYS * 24 * 3600) }
  );
}