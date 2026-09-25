import {
  json, makeSetCookie, hashPassword, createSession, SESSION_DAYS
} from '../_lib/auth.js';
import { checkRateLimit, getClientIP } from '../_lib/ratelimit.js';

// 用户不存在时用的假盐，用来消除时间差（防用户名枚举）
const DUMMY_SALT = '00000000000000000000000000000000';  // 32 hex = 16 bytes

const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
const rl = await checkRateLimit(env, 'login:' + ip + ':' + username, 5 * 60 * 1000, 10);
if (!rl.ok) {
  return json({ error: '尝试次数过多，请 5 分钟后再试' }, 429);
}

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

  //  限流：按 IP + 用户名，5 分钟 10 次
  //    按 IP 单独限流太严（同一 NAT 后的用户会互相影响）
  //    按用户名单独限流可被换 IP 绕过
  //    组合起来能挡住"针对某个账号的爆破"
  const ip = getClientIP(request);
  const rl = await checkRateLimit(
    env,
    'login:' + ip + ':' + username,
    5 * 60 * 1000,
    10
  );
  if (!rl.ok) {
    return json({ error: '尝试次数过多，请 5 分钟后再试' }, 429);
  }

  const user = await env.DB.prepare(
    'SELECT id, username, password_hash, password_salt FROM users WHERE username = ?'
  ).bind(username).first();

  //  用户不存在时也跑一次假 PBKDF2，消除时间差（防用户名枚举）

  if (!user) {
    try { await hashPassword(password, DUMMY_SALT); } catch (e) {}
    return json({ error: '用户名或密码错误' }, 401);
  }

  const hash = await hashPassword(password, user.password_salt);
  if (hash !== user.password_hash) {
    return json({ error: '用户名或密码错误' }, 401);
  }

  const token = await createSession(env, user.id);

  //  返回完整字段，避免登录后前端状态不完整
  const full = await env.DB.prepare(
    'SELECT id, username, bio, avatar_url, is_admin, is_owner, former_owner, created_at, tab_size FROM users WHERE id = ?'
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
        created_at: full.created_at,
        tab_size: full.tab_size || 2
      }
    },
    200,
    { 'Set-Cookie': makeSetCookie('sid', token, SESSION_DAYS * 24 * 3600) }
  );
}