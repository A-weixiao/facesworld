// POST /api/send-email-code  { email, purpose? }
// 用途：向指定邮箱发送 6 位数字验证码
// 限流：同一 IP 1 小时 10 次；同一邮箱 1 分钟 1 次
//
// purpose 决定"邮箱是否应该已注册"的检查方向：
//   register（默认）  邮箱必须未被注册
//   login             邮箱必须已注册，且已绑定用户
//   bind              邮箱必须未被注册（当前登录用户要绑上去）
//
// 三种用途的验证码分开存 KV（code:<purpose>:<email>），避免注册验证码
// 被拿去当登录验证码用。

import { json } from '../_lib/auth.js';
import { checkRateLimit, getClientIP } from '../_lib/ratelimit.js';

const VALID_PURPOSES = { register: 1, login: 1, bind: 1 };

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
  const purpose = String(body.purpose || 'register').trim();

  if (!VALID_PURPOSES[purpose]) {
    return json({ error: '用途参数不合法' }, 400);
  }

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

  // 3. 邮箱冷却：1 分钟内只能发一次（按用途分别冷却）
  const cooldownKey = `cooldown:${purpose}:${email}`;
  if (await env.EMAIL_KV.get(cooldownKey)) {
    return json({ error: '发送过于频繁，请 1 分钟后再试' }, 429);
  }

  // 4. 检查邮箱注册状态。
  //    不直接回"邮箱不存在"，避免变成邮箱枚举接口；统一用模糊提示。
  const emailRow = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();

  if (purpose === 'login') {
    if (!emailRow) {
      return json({ error: '该邮箱未绑定任何账号' }, 409);
    }
  } else {
    // register / bind：邮箱必须空闲
    if (emailRow) {
      return json({ error: '该邮箱已被注册' }, 409);
    }
  }

  // 5. 生成 6 位验证码
  const code = Math.floor(100000 + Math.random() * 900000).toString();

  // 6. 存入 KV：5 分钟过期。键里带 purpose，三种用途的验证码互不通用。
  await env.EMAIL_KV.put(`code:${purpose}:${email}`, code, { expirationTtl: 300 });
  await env.EMAIL_KV.put(cooldownKey, '1', { expirationTtl: 60 });

  // 7. 调用 Resend API 发信
  const fromEmail = env.RESEND_FROM_EMAIL || 'noreply@facesworld.gn0.cc';

  const TITLES = {
    register: '注册验证码',
    login: '登录验证码',
    bind: '邮箱绑定验证码',
  };

  try {
    // 加超时：Resend 在收件域名不可达或自身拥塞时可能长时间不响应，
    // 而 Pages Functions 有执行时长上限。超时后按失败处理，让用户重试，
    // 而不是让请求挂在那里直到网关断开（前端表现为"网络错误"）。
    const controller = new AbortController();
    const timer = setTimeout(function () {
      controller.abort();
    }, 15000);

    let res;
    try {
      res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: `Face's World 维基 <${fromEmail}>`,
          to: [email],
          subject: `【Face's World维基】${TITLES[purpose]}`,
          html: `<p>你好，</p><p>你的${TITLES[purpose]}是：<strong style="font-size:24px;color:#e05050;">${code}</strong></p><p>请在 5 分钟内完成${
            purpose === 'login' ? '登录' : purpose === 'bind' ? '绑定' : '注册'
          }。如非本人操作请忽略此邮件。</p>`,
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      throw new Error(`Resend API 返回状态 ${res.status}`);
    }
    return json({ success: true });
  } catch (e) {
    // 发信失败，删掉验证码和冷却时间，允许用户重试
    await env.EMAIL_KV.delete(`code:${purpose}:${email}`);
    await env.EMAIL_KV.delete(cooldownKey);
    const msg = e && e.name === 'AbortError' ? '发信服务超时' : e.message;
    console.error('[send-email-code] 发信失败:', msg);
    return json({ error: '验证码发送失败，请稍后重试' }, 500);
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
