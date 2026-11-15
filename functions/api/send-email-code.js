// POST /api/send-email-code  { email }
// 用途：向指定邮箱发送 6 位数字验证码
// 限流：同一 IP 1 小时 10 次；同一邮箱 1 分钟 1 次

import { json } from '../_lib/auth.js';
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

  // 1. 基础格式校验
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ error: '邮箱格式不正确' }, 400);
  }

  // 2. IP 限流：防止脚本恶意刷邮件
  const ip = getClientIP(request);
  const rlIp = await checkRateLimit(env, 'sendmail-ip:' + ip, 60 * 60 * 1000, 10);
  if (!rlIp.ok) {
    return json({ error: '操作过于频繁，请稍后再试' }, 429);
  }

  // 3. 邮箱冷却：1 分钟内只能发一次
  const cooldownKey = `cooldown:${email}`;
  if (await env.EMAIL_KV.get(cooldownKey)) {
    return json({ error: '发送过于频繁，请 1 分钟后再试' }, 429);
  }

  // 4. 检查邮箱是否已被注册
  const emailExists = await env.DB.prepare('SELECT id FROM users WHERE email = ?')
    .bind(email)
    .first();
  if (emailExists) {
    return json({ error: '该邮箱已被注册' }, 409);
  }

  // 5. 生成 6 位验证码
  const code = Math.floor(100000 + Math.random() * 900000).toString();

  // 6. 存入 KV：5 分钟过期
  await env.EMAIL_KV.put(`code:${email}`, code, { expirationTtl: 300 });
  await env.EMAIL_KV.put(cooldownKey, '1', { expirationTtl: 60 });

  // 7. 调用 Resend API 发信
  const fromEmail = env.RESEND_FROM_EMAIL || 'noreply@facesworld.gn0.cc';

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `Face's World 维基 <${fromEmail}>`,
        to: [email],
        subject: "【Face's World维基】注册验证码",
        html: `<p>你好，</p><p>你的注册验证码是：<strong style="font-size:24px;color:#e05050;">${code}</strong></p><p>请在 5 分钟内完成注册。如非本人操作请忽略此邮件。</p>`,
      }),
    });

    if (!res.ok) {
      throw new Error(`Resend API 返回状态 ${res.status}`);
    }
    return json({ success: true });
  } catch (e) {
    // 发信失败，删掉验证码和冷却时间，允许用户重试
    await env.EMAIL_KV.delete(`code:${email}`);
    await env.EMAIL_KV.delete(cooldownKey);
    console.error('[send-email-code] 发信失败:', e.message);
    return json({ error: '验证码发送失败，请稍后重试' }, 500);
  }
}
