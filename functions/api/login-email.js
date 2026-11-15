// POST /api/login-email  { email, code }
// 用途：用「邮箱 + 验证码」登录（与用户名密码登录并列的另一种方式）
// 权限：公开
// 限流：按 IP 每分钟 10 次；按邮箱 每分钟 3 次
//
// 与 /api/login 的差异：
//   - 不需要密码，凭邮箱验证码登录
//   - 验证码由 /api/send-email-code 且 purpose=login 生成
//   - 验证码一次性：校验成功后立即删除

import { json, makeSetCookie, createSession, SESSION_DAYS } from '../_lib/auth.js';
import { checkRateLimit, getClientIP } from '../_lib/ratelimit.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const cl = request.headers.get('content-length');
  if (cl && parseInt(cl, 10) > 10 * 1024) {
    return json({ error: '请求过大' }, 413);
  }

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: '请求格式错误' }, 400);
  }

  const email = String(body.email || '')
    .trim()
    .toLowerCase();
  const code = String(body.code || '').trim();

  if (!email || !code) {
    return json({ error: '请填写邮箱和验证码' }, 400);
  }
  if (!/^\d{6}$/.test(code)) {
    return json({ error: '验证码为 6 位数字' }, 400);
  }

  const ip = getClientIP(request);

  const rlIp = await checkRateLimit(env, 'loginemail-ip:' + ip, 60 * 1000, 10);
  if (!rlIp.ok) {
    return json({ error: '尝试次数过多，请 1 分钟后再试' }, 429);
  }

  const rlEmail = await checkRateLimit(env, 'loginemail:' + email, 60 * 1000, 3);
  if (!rlEmail.ok) {
    return json({ error: '尝试次数过多，请 1 分钟后再试' }, 429);
  }

  // 先取验证码（不删除，验证通过才删，失败时允许重试到限流上限）
  const expected = await env.EMAIL_KV.get(`code:login:${email}`);
  if (!expected) {
    return json({ error: '验证码已过期，请重新获取' }, 401);
  }
  if (expected !== code) {
    return json({ error: '验证码不正确' }, 401);
  }

  const user = await env.DB.prepare(
    'SELECT id, username, bio, avatar_url, is_admin, is_owner, former_owner, created_at, tab_size, show_frame ' +
      'FROM users WHERE email = ?',
  )
    .bind(email)
    .first();

  if (!user) {
    return json({ error: '该邮箱未绑定任何账号' }, 401);
  }

  // 验证码一次性
  await env.EMAIL_KV.delete(`code:login:${email}`);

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
