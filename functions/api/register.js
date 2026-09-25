// ==============================================================
// functions/api/register.js
// POST /api/register
// body: { username, password, website, turnstileToken }
//   · website 是蜜罐字段，真人为空
// ==============================================================

import {
  json, makeSetCookie, hashPassword, randomHex,
  validateUsername, validatePassword,
  createSession, SESSION_DAYS
} from '../_lib/auth.js';
import { checkRateLimit, getClientIP } from '../_lib/ratelimit.js';

const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
const rl = await checkRateLimit(env, 'register:' + ip, 60 * 60 * 1000, 5);
if (!rl.ok) {
  return json({ error: '注册过于频繁，请稍后再试' }, 429);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  // content-length 预检
  var cl = request.headers.get('content-length');
  if (cl && parseInt(cl, 10) > 100 * 1024) {
    return json({ error: '请求过大' }, 413);
  }

  //  限流：按 IP，1 小时 5 次
  //    放在 Turnstile 验证之前 —— 避免攻击者反复消耗 Turnstile 配额
  const ip = getClientIP(request);
  const rl = await checkRateLimit(env, 'register:' + ip, 60 * 60 * 1000, 5);
  if (!rl.ok) {
    return json({ error: '注册过于频繁，请 1 小时后再试' }, 429);
  }

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const username = (body.username || '').trim();
  const password = body.password || '';
  const honeypot = (body.website || '').trim();
  const token    = body.turnstileToken || '';

  // ---- 蜜罐 ----
  if (honeypot) {
    return json({ error: '注册失败' }, 400);
  }

  // ---- 基础校验 ----
  const uErr = validateUsername(username);
  if (uErr) return json({ error: uErr }, 400);
  const pErr = validatePassword(password);
  if (pErr) return json({ error: pErr }, 400);
  if (!token) return json({ error: '缺少人机验证' }, 400);

  // ---- Turnstile ----
  const turnstileRes = await fetch(
    'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        secret: env.TURNSTILE_SECRET_KEY,
        response: token,
        remoteip: request.headers.get('CF-Connecting-IP') || ''
      })
    }
  );
  const turnstileData = await turnstileRes.json();
  if (!turnstileData.success) {
    return json({ error: '人机验证失败，请重试' }, 400);
  }

  // ---- 用户名占用 ----
  const existUser = await env.DB.prepare(
    'SELECT id FROM users WHERE username = ?'
  ).bind(username).first();
  if (existUser) return json({ error: '用户名已被占用' }, 409);

  // ---- 创建用户 ----
  const salt = randomHex(16);
  const hash = await hashPassword(password, salt);
  const now = new Date().toISOString();

  var userId;
  try {
    const result = await env.DB.prepare(
      'INSERT INTO users (username, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?)'
    ).bind(username, hash, salt, now).run();
    userId = result.meta.last_row_id;
  } catch (e) {
    return json({ error: '注册失败：' + e.message }, 500);
  }

  const sessionToken = await createSession(env, userId);

  const full = await env.DB.prepare(
    'SELECT id, username, bio, avatar_url, is_admin, is_owner, former_owner, created_at, tab_size FROM users WHERE id = ?'
  ).bind(userId).first();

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
        created_at: full.created_at,
        tab_size: full.tab_size || 2
      }
    },
    200,
    { 'Set-Cookie': makeSetCookie('sid', sessionToken, SESSION_DAYS * 24 * 3600) }
  );
}