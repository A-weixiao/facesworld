// POST /api/login  { username, password }
// 权限：公开
// 限流：按 IP 每分钟 30 次；按 IP + 用户名 每分钟 3 次

import { json, makeSetCookie, hashPassword, createSession, SESSION_DAYS } from '../_lib/auth.js';
import { checkRateLimit, getClientIP } from '../_lib/ratelimit.js';

// 用户不存在时执行的假盐，用于消除时间差，防止用户名枚举。
// 32 位十六进制 = 16 字节。
const DUMMY_SALT = '00000000000000000000000000000000';

export async function onRequestPost(context) {
  const { request, env } = context;

  const cl = request.headers.get('content-length');
  if (cl && parseInt(cl, 10) > 100 * 1024) {
    return json({ error: '请求过大' }, 413);
  }

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: '请求格式错误' }, 400);
  }

  const username = (body.username || '').trim();
  const password = body.password || '';

  if (username.length > 50) {
    return json({ error: '参数错误' }, 400);
  }

  if (!username || !password) {
    return json({ error: '请填写用户名和密码' }, 400);
  }

  const ip = getClientIP(request);

  // 两层限流：
  //   按 IP 防止换用户名遍历，NAT 后多人共享出口 IP，阈值放宽至 30。
  //   按 IP + 用户名防止单账号爆破。
  const rlIp = await checkRateLimit(env, 'login-ip:' + ip, 60 * 1000, 30);
  if (!rlIp.ok) {
    return json({ error: '尝试次数过多，请 1 分钟后再试' }, 429);
  }

  const rlUser = await checkRateLimit(env, 'login:' + ip + ':' + username, 60 * 1000, 3);
  if (!rlUser.ok) {
    return json({ error: '尝试次数过多，请 1 分钟后再试' }, 429);
  }

  const user = await env.DB.prepare(
    'SELECT id, username, password_hash, password_salt, ' +
      'bio, avatar_url, is_admin, is_owner, former_owner, created_at, tab_size, show_frame ' +
      'FROM users WHERE username = ?',
  )
    .bind(username)
    .first();

  // 用户不存在时同样执行一次假 PBKDF2，消除时间差
  if (!user) {
    try {
      await hashPassword(password, DUMMY_SALT);
    } catch (e) {}
    return json({ error: '用户名或密码错误' }, 401);
  }

  const hash = await hashPassword(password, user.password_salt);
  if (hash !== user.password_hash) {
    return json({ error: '用户名或密码错误' }, 401);
  }

  const token = await createSession(env, user.id);

  return json(
    {
      user: {
        id: user.id,
        username: user.username,
        bio: user.bio || '啥也木有',
        avatar_url: user.avatar_url,
        is_admin: !!user.is_admin,
        is_owner: !!user.is_owner,
        former_owner: !!user.former_owner,
        created_at: user.created_at,
        tab_size: user.tab_size || 2,
        show_frame: user.show_frame !== 0,
      },
    },
    200,
    { 'Set-Cookie': makeSetCookie('sid', token, SESSION_DAYS * 24 * 3600, env) },
  );
}

// Pages 部署兼容：只导出 onRequestPost 的路由在本站的构建形态下不会被
// 注册（实测 POST 返回 404），而导出 onRequest 的路由正常。此处补一个
// 方法感知的分发入口，避免把 GET 也错误地送进 POST 处理器。
export async function onRequest(context) {
  const method = context.request.method;
  if (method !== 'POST') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'POST', 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  return onRequestPost(context);
}
