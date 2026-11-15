// POST /api/bind-email  { email, code }
// 用途：为当前登录账号绑定邮箱
// 权限：登录用户
// 限流：按用户 每小时 5 次
//
// 设计说明：
//   - 验证码由 /api/send-email-code 且 purpose=bind 生成
//   - 邮箱必须未被其他账号占用（users.email 需有 UNIQUE 约束）
//   - 已绑定邮箱的账号需要先解绑才能换绑，避免被撞库后直接改掉找回途径
//   - 绑定成功后强制写入，不做"待确认"状态

import { json, requireLogin, readJsonBody } from '../_lib/auth.js';
import { checkRateLimit } from '../_lib/ratelimit.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const rl = await checkRateLimit(env, 'bindemail:' + user.id, 60 * 60 * 1000, 5);
  if (!rl.ok) {
    return json({ error: '操作过于频繁，请稍后再试' }, 429);
  }

  const b = await readJsonBody(request);
  if (b.error) return b.error;

  const email = String(b.body.email || '')
    .trim()
    .toLowerCase();
  const code = String(b.body.code || '').trim();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ error: '邮箱格式不正确' }, 400);
  }
  if (!/^\d{6}$/.test(code)) {
    return json({ error: '验证码为 6 位数字' }, 400);
  }

  // 当前账号状态
  const self = await env.DB.prepare('SELECT id, email FROM users WHERE id = ?')
    .bind(user.id)
    .first();
  if (!self) return json({ error: '账号不存在' }, 404);

  if (self.email) {
    return json({ error: '当前账号已绑定邮箱，如需更换请联系站长' }, 409);
  }

  // 邮箱是否被占用
  const taken = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  if (taken) {
    return json({ error: '该邮箱已被其他账号绑定' }, 409);
  }

  // 校验验证码
  const expected = await env.EMAIL_KV.get(`code:bind:${email}`);
  if (!expected) {
    return json({ error: '验证码已过期，请重新获取' }, 401);
  }
  if (expected !== code) {
    return json({ error: '验证码不正确' }, 401);
  }

  // 写入。WHERE email IS NULL 保证并发下不会覆盖别人刚绑的邮箱。
  const upd = await env.DB.prepare(
    'UPDATE users SET email = ? WHERE id = ? AND (email IS NULL OR email = ?)',
  )
    .bind(email, user.id, email)
    .run();

  const changes = (upd.meta && upd.meta.changes) || 0;
  if (changes === 0) {
    return json({ error: '绑定失败，请刷新后重试' }, 409);
  }

  await env.EMAIL_KV.delete(`code:bind:${email}`);

  return json({ success: true, email });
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
