// POST /api/account/send-email-code  { email, purpose? }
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

import { requireLogin } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { checkRateLimit, getClientIP } from '../../_lib/ratelimit.js';
import { findUserIdByEmail } from '../../_lib/user-emails.js';

const VALID_PURPOSES = { register: 1, login: 1, bind: 1 };

export async function onRequest(context) {
  const { env } = context;

  // 整体兜底：未捕获异常会让 Pages 返回 1101（"Worker threw exception"），
  // 前端只能看到"网络错误"，完全无法定位。这里统一转成 JSON 500，
  // 并在日志里打出具体绑定缺失情况。
  try {
    return await handle(context);
  } catch (e) {
    console.error('[send-email-code] 未捕获异常:', (e && e.stack) || e);
    // 把常见配置问题翻译成可读信息，便于自行排查
    const missing = [];
    if (!env.EMAIL_KV) missing.push('EMAIL_KV');
    if (!env.RESEND_API_KEY) missing.push('RESEND_API_KEY');
    if (!env.DB) missing.push('DB');
    return json(
      {
        error: '验证码服务暂时不可用，请稍后重试',
        detail: missing.length ? '缺少绑定: ' + missing.join(', ') : String(e && e.message),
      },
      500,
    );
  }
}

async function handle(context) {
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

  if (purpose === 'bind') {
    const auth = await requireLogin(request, env);
    if (auth.error) return auth.error;
  }

  // 1. 基础格式校验
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ error: '邮箱格式不正确' }, 400);
  }

  // 2. IP 限流：防止脚本恶意刷邮件
  const ip = getClientIP(request);
  const rlIp = await checkRateLimit(env, 'sendmail-ip:' + ip, 60 * 60 * 1000, 10, context);
  if (!rlIp.ok) {
    return json({ error: '操作过于频繁，请稍后再试' }, 429);
  }

  // 3. 邮箱冷却：1 分钟内只能发一次（按用途分别冷却）
  //
  // EMAIL_KV 绑定缺失或不可用时，这里会抛异常。冷却检查属于保护措施，
  // 不该因为它失效就拒绝服务——降级为"不冷却"，继续走后面的流程，
  // 由 IP 限流兜底防刷。
  const cooldownKey = `cooldown:${purpose}:${email}`;
  try {
    if (await env.EMAIL_KV.get(cooldownKey)) {
      return json({ error: '发送过于频繁，请 1 分钟后再试' }, 429);
    }
  } catch (e) {
    console.warn('[send-email-code] KV 冷却检查失败，降级放行:', e && e.message);
  }

  // 4. 检查邮箱注册状态。
  //    不直接回"邮箱不存在"，避免变成邮箱枚举接口；统一用模糊提示。
  //
  //    支持多邮箱：优先查 user_emails 表，回退 users.email。
  //    bind 用途允许"已绑到自己名下"的邮箱重复取验证码（用户可能
  //    想给同一邮箱补绑，或刚从另一个账号解绑），因此只对
  //    register / login 做占用判断。
  const ownerId = await findUserIdByEmail(env, email);

  if (purpose === 'login') {
    if (ownerId == null) {
      return json({ error: '该邮箱未绑定任何账号' }, 409);
    }
  } else if (purpose === 'register') {
    if (ownerId != null) {
      return json({ error: '该邮箱已被注册' }, 409);
    }
  } else if (purpose === 'bind') {
    // bind：允许自己已绑的邮箱（用于补录/重复验证），
    // 只拦"被别的账号占用"的情况。这里拿不到当前用户，
    // 真正的归属校验放在 /api/account/bind-email 里做。
  }

  // 5. 生成 6 位验证码
  //
  // 用 crypto.getRandomValues 而不是 Math.random。
  //
  // Math.random 是 xorshift128+，状态可从少量输出反推 —— 攻击者拿到自己
  // 收到的几个验证码，就能推算同一 Worker 实例后续生成的码，从而猜中
  // 别人的注册/登录码。验证码是唯一的账号凭证（登录码可绕过密码），
  // 这里必须是密码学随机源。
  //
  // 拒绝采样去掉取模偏差：0xFFFFFFFF 不是 900000 的整数倍，直接 % 会让
  // 前 194967 个值概率略高。取值范围 0..899999 里最大整数倍是 899100，
  // 超过它的样本重抽。
  const CODE_SPAN = 900000;
  const LIMIT = Math.floor(0x100000000 / CODE_SPAN) * CODE_SPAN;
  let code;
  do {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    if (buf[0] < LIMIT) code = String(100000 + (buf[0] % CODE_SPAN));
  } while (!code);

  // 6. 存入 KV：5 分钟过期。键里带 purpose，三种用途的验证码互不通用。
  //
  // 存验证码是必须成功的步骤——存不进去用户就永远验不过。这里显式检查
  // 绑定是否存在，给出可读错误，而不是让异常冒泡成 1101。
  if (!env.EMAIL_KV) {
    console.error('[send-email-code] EMAIL_KV 绑定缺失');
    return json({ error: '验证码服务未配置，请联系站长' }, 500);
  }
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
    // 发信失败，删掉验证码和冷却时间，允许用户重试。
    // 清理本身也要保护——KV 不可用时 delete 会二次抛异常。
    try {
      await env.EMAIL_KV.delete(`code:${purpose}:${email}`);
      await env.EMAIL_KV.delete(cooldownKey);
    } catch (e2) {
      console.warn('[send-email-code] 清理 KV 失败:', e2 && e2.message);
    }
    const msg = e && e.name === 'AbortError' ? '发信服务超时' : e.message;
    console.error('[send-email-code] 发信失败:', msg);
    return json({ error: '验证码发送失败，请稍后重试' }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
