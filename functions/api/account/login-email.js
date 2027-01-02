// POST /api/account/login-email  { email, code }
// 用途：用「邮箱 + 验证码」登录（与用户名密码登录并列的另一种方式）
// 权限：公开
// 限流：按 IP 每分钟 10 次；按邮箱 每分钟 3 次
//
// 与 /api/account/login 的差异：
//   - 不需要密码，凭邮箱验证码登录
//   - 验证码由 /api/account/send-email-code 且 purpose=login 生成
//   - 验证码一次性：校验成功后立即删除

import { makeSetCookie, createSession, SESSION_DAYS } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { checkRateLimit, getClientIP } from '../../_lib/ratelimit.js';
import { findUserIdByEmail } from '../../_lib/user-emails.js';

export async function onRequest(context) {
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

  const rlIp = await checkRateLimit(env, 'loginemail-ip:' + ip, 60 * 1000, 10, context);
  if (!rlIp.ok) {
    return json({ error: '尝试次数过多，请 1 分钟后再试' }, 429);
  }

  const rlEmail = await checkRateLimit(env, 'loginemail:' + email, 60 * 1000, 3, context);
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

  // 消费验证码 —— 必须原子。
  //
  // 原实现的注释写着"验证码一次性：校验成功后立即删除"，但 KV 的
  // get/delete 不是原子的：两个并发请求可以都读到同一个验证码、都通过
  // 比对、都建出会话，然后各自删一次 —— 这就是"验证码双花"。
  //
  // KV 没有 CAS，所以这里把"谁先消费"的判定挪到 D1（写操作串行执行）。
  // checkRateLimit 内部是
  //   INSERT ... ON CONFLICT(key, window_start) DO UPDATE SET count = count + 1
  //   RETURNING count
  // 单条语句原子递增。把 key 绑到 <邮箱>:<验证码>，额度设为 1：
  // 第一个请求拿到 count=1（放行），第二个并发请求拿到 count=2（拒绝）。
  // 换一个验证码就是换一个 key，正常重试不受影响。
  //
  // 窗口用 5 分钟桶，与验证码本身的 TTL 一致；跨桶重放的窗口期必然
  // 落在验证码已过期之后，会被上面的 KV get 挡住。
  //
  // 注意这里与其它调用点不同，是**失败关闭**的：checkRateLimit 在 D1
  // 故障时会返回 { ok: true, count: 0 }（它自己的语义是"宁可漏拦不可误拦"），
  // 但在这里"漏拦"等于允许双花。count === 0 只可能来自那条降级分支，
  // 所以一并拒绝。紧随其后的用户查询同样依赖 D1，D1 真挂了这次登录
  // 本来也走不下去。
  const consumed = await checkRateLimit(env, 'emailcode:' + email + ':' + code, 5 * 60 * 1000, 1, context);
  if (!consumed.ok || consumed.count === 0) {
    return json({ error: '验证码已被使用或服务暂时不可用，请重新获取' }, 401);
  }

  // 用邮箱反查账号：支持 user_emails 多邮箱表，回退 users.email
  const userId = await findUserIdByEmail(env, email);
  if (!userId) {
    return json({ error: '该邮箱未绑定任何账号' }, 401);
  }

  const user = await env.DB.prepare(
    'SELECT id, username, bio, avatar_url, is_admin, is_owner, former_owner, created_at, tab_size, show_frame ' +
      'FROM users WHERE id = ?',
  )
    .bind(userId)
    .first();

  if (!user) {
    return json({ error: '该邮箱未绑定任何账号' }, 401);
  }

  // 顺手清掉 KV 里的验证码，缩小残留窗口。失败不影响结果：
  // 真正保证一次性的是上面 D1 里的那句原子递增。
  try {
    await env.EMAIL_KV.delete(`code:login:${email}`);
  } catch (e) {
    console.warn('[login-email] 清理验证码失败:', e && e.message);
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
      },
    },
    200,
    { 'Set-Cookie': makeSetCookie('sid', token, SESSION_DAYS * 24 * 3600, env) },
  );
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
