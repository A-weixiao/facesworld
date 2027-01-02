// POST /api/account/register  { username, password, website, turnstileToken }
// 权限：公开
// 限流：按 IP，每小时 5 次
//
// 反自动化措施：
//   website 为蜜罐字段，正常用户留空
//   turnstileToken 为 Cloudflare Turnstile 的验证令牌

import { makeSetCookie, hashPassword, randomHex, validateUsername, validatePassword, createSession, SESSION_DAYS } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { checkRateLimit, getClientIP } from '../../_lib/ratelimit.js';
import { sendMessage } from '../../_lib/messages.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequest(context) {
  const { request, env } = context;

  const cl = request.headers.get('content-length');
  if (cl && parseInt(cl, 10) > 100 * 1024) {
    return json({ error: '请求过大' }, 413);
  }

  // 限流置于 Turnstile 之前，避免攻击者反复消耗 Turnstile 配额
  const ip = getClientIP(request);
  const rl = await checkRateLimit(env, 'register:' + ip, 60 * 60 * 1000, 5, context);
  if (!rl.ok) {
    return json({ error: '注册过于频繁，请稍后再试' }, 429);
  }

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: '请求格式错误' }, 400);
  }

  const username = (body.username || '').trim();
  const password = body.password || '';
  const email = (body.email || '').trim().toLowerCase();
  const emailCode = (body.emailCode || '').trim();
  const honeypot = (body.website || '').trim();
  const token = body.turnstileToken || '';

  if (!email) return json({ error: '请提供邮箱' }, 400);
  if (!emailCode) return json({ error: '请提供邮箱验证码' }, 400);

  if (honeypot) {
    return json({ error: '注册失败' }, 400);
  }

  const uErr = validateUsername(username);
  if (uErr) return json({ error: uErr }, 400);
  const pErr = validatePassword(password, username);
  if (pErr) return json({ error: pErr }, 400);
  if (!token) return json({ error: '缺少人机验证' }, 400);

  // 先校验邮箱验证码
  const expectedCode = await env.EMAIL_KV.get(`code:register:${email}`);
  if (!expectedCode || expectedCode !== emailCode) {
    return json({ error: '邮箱验证码错误或已过期' }, 400);
  }

  const turnstileRes = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      secret: env.TURNSTILE_SECRET_KEY,
      response: token,
      remoteip: request.headers.get('CF-Connecting-IP') || '',
    }),
  });
  const turnstileData = await turnstileRes.json();
  if (!turnstileData.success) {
    return json({ error: '人机验证失败，请重试' }, 400);
  }

  // 用户名唯一性按小写比较。
  //
  // SQLite 对 TEXT 默认大小写敏感，而 validateUsername 允许大小写混排，
  // 于是 `Face` 与 `face` 可以并存 —— 视觉上完全一样，可用来冒充他人。
  // 同理，`alice` 改成 `Alice` 后旧名立刻空出，任何人可抢注；而
  // forum_comments.author / admin_logs.actor_name 存的是用户名快照，
  // 历史归属就此错乱。
  //
  // 这里做前置检查给出友好提示。并发下的最后一道防线是数据库索引，
  // 需由站长在 D1 上手动执行一次（本仓库没有自动迁移）：
  //
  //   CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower
  //     ON users (LOWER(username));
  //
  // 若执行时因历史数据里已存在 Face/face 这类冲突而失败，先查出冲突行
  // 并改名，再建索引：
  //
  //   SELECT LOWER(username) AS u, COUNT(*) AS c, GROUP_CONCAT(id)
  //     FROM users GROUP BY u HAVING c > 1;
  //
  // 索引未建时本函数仍然有效（只是并发窗口存在），不会因此报错。
  const existUser = await env.DB.prepare('SELECT id, username FROM users WHERE LOWER(username) = ?')
    .bind(username.toLowerCase())
    .first();
  if (existUser) return json({ error: '用户名已被占用' }, 409);

  const salt = randomHex(16);
  const hash = await hashPassword(password, salt);
  // created_at 必须存毫秒数，不能存 ISO 字符串。
  //
  // 读取侧（_lib/auth.js:217 与 _lib/email-penalty.js:95）统一写的是
  //   Number(row.created_at) || 0
  // 而 Number('2026-12-08T11:11:42.000Z') 是 NaN，`|| 0` 归零，于是
  // emailPenaltyStage() 第一行 `if (!created) return { stage: 0 }` 直接返回 ——
  // **未绑邮箱的梯度惩罚对所有新注册账号永远不生效**。
  //
  // 同表其它时间字段（user_emails.created_at、sessions.created_at）本来就是
  // 毫秒数，这里跟它们对齐。
  const now = Date.now();

  let userId;
  // 两条 INSERT 必须在同一个 batch 里（D1 的 batch 是事务性的）。
  //
  // 原先 users 与 user_emails 是两次独立写入：第一条成功、第二条因
  // UNIQUE(email) 失败时直接 return 409，**users 那行原样留下** ——
  // 密码哈希是完整的，于是产生一个「没有邮箱、但能正常登录」的账号
  // （login.js 不校验邮箱绑定）。叠加验证码在删除前被并发复用，一枚码
  // 能产出多个这样的马甲账号。
  //
  // 第二条用 last_insert_rowid() 取刚插入的 users.id：不能用
  // `WHERE username = ?`，因为 username 没有唯一约束（唯一性靠业务校验
  // 与可选的 lower 索引），并发窗口里可能取到别人的行。
  try {
    const results = await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO users (username, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?)',
      ).bind(username, hash, salt, now),
      env.DB.prepare(
        'INSERT INTO user_emails (user_id, email, is_primary, created_at) ' +
          'VALUES (last_insert_rowid(), ?, 1, ?)',
      ).bind(email, now),
    ]);

    const first = results && results[0];
    userId = first && first.meta ? first.meta.last_row_id : null;
    if (!userId) throw new Error('注册失败：未能取得用户 ID');
  } catch (e) {
    // 并发注册同名用户会命中 UNIQUE 约束。前置 SELECT 已做检查，
    // 但两次请求之间存在时间差（TOCTOU）。识别 UNIQUE 冲突后返回 409。
    //
    // 错误文本要过 safeErrorText：这是公开端点，不能让
    // `D1_ERROR: no such table: user_emails` 这类 schema 明文回给匿名请求者。
    const msg = String((e && e.message) || e);
    if (/UNIQUE constraint failed.*users/i.test(msg)) {
      return json({ error: '用户名已被占用' }, 409);
    }
    if (/UNIQUE constraint/i.test(msg)) {
      return json({ error: '该邮箱已被注册' }, 409);
    }
    return json({ error: safeErrorText(e) }, 500);
  }

  await env.EMAIL_KV.delete(`code:register:${email}`);

  const sessionToken = await createSession(env, userId);

  const full = await env.DB.prepare(
    'SELECT id, username, bio, avatar_url, is_admin, is_owner, former_owner, created_at, tab_size, show_frame FROM users WHERE id = ?',
  )
    .bind(userId)
    .first();

  // 发送欢迎消息，失败不影响注册。
  // 欢迎语中包含个人主页地址，引导新人了解个人页面。
  try {
    // 站点页面数查询失败时降级为"不少"，不阻断欢迎消息发送
    let pagesRow = null;
    try {
      pagesRow = await env.DB.prepare('SELECT COUNT(*) AS c FROM pages').first();
    } catch (e) {
      // 忽略：COUNT 失败不应阻断注册流程
    }

    const welcome =
      "# Face's World 维基欢迎你，" +
      full.username +
      '=）\n\n' +
      '别误会啊，这可不是我特意来欢迎你的，只是欢迎的模板而已，不要想多了！\n' +
      '就在你登进来的这一刻，已经有 ' +
      (pagesRow?.c || '不少') +
      ' 篇条目待在这里了。 乱七八糟什么题材都有。\n' +
      '不过才、才不是给你看的呢！\n' +
      '随便逛随便逛，爱看哪篇是你的自由，不过…我、我才不想让你看我的网站呢！\n\n' +
      '要是脑子一热，打算写点东西留在这里，[沙盒站](/sandbox)倒是还有空位。\n' +
      '…… 才不是专门留给你的！只是刚好空着而已！\n\n' +
      // 教程在沙盒站，必须写**跨站绝对地址**。
      //
      // 这条消息在主站域下渲染，写相对路径 `/sandbox/tutorial` 会变成
      // https://facesworld.gn0.cc/sandbox/tutorial —— 主站没有这个页面，
      // 而主站对 /tutorial 的重写也已撤掉（教程归属沙盒站，主站走正常 404）。
      // 所以这里拼子站域名。
      '先看完[创作者教程](https://sandbox.' +
      ((env && env.BASE_DOMAIN) || 'facesworld.gn0.cc') +
      '/sandbox/tutorial)再动笔。 要是乱写一通踩满坑，之后跑来哭唧唧找我诉苦，我才不会搭理你呢！\n' +
      '---\n\n' +
      '你的个人主页： /users/' +
      full.id +
      '\n' +
      '点右上角你自己的用户名也能进去，这点都要我特意说，真是麻烦!\n' +
      '碰到搞不定、想不通的事，你可以给站长发站内消息。 但是不许催回复！我才不想看你的消息！\n' +
      "—— Face's World\n" +
      '<span class="md-note">内容由<a href="https://www.doubao.com">豆包ai</a>生成</span>';

    context.waitUntil(sendMessage(env, userId, welcome, null));
  } catch (e) {
    console.warn('[register] 欢迎消息发送失败:', e.message);
  }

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
        tab_size: full.tab_size || 2,
      },
    },
    200,
    { 'Set-Cookie': makeSetCookie('sid', sessionToken, SESSION_DAYS * 24 * 3600, env) },
  );
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
