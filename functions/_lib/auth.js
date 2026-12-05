// 账号系统公共函数
// 依赖：无
// 导出：cookie 工具、密码哈希、会话管理、请求级用户缓存、端点样板
//
// 本文件位于 _lib/ 下划线目录，不参与 Pages 路由，仅作为共享模块。

export { formatJsonArray } from './util.js';

export const SESSION_DAYS = 30;

export function json(obj, status, extraHeaders) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign(
      {
        'Content-Type': 'application/json; charset=utf-8',
      },
      extraHeaders || {},
    ),
  });
}

export function getCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  const match = header.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  if (!match) return null;

  // decodeURIComponent 遇到畸形的百分号编码会抛 URIError（例如 "%" 或
  // "%E0%A4%A"）。浏览器截断的旧 cookie、隐私插件改写过的 cookie 都能
  // 产生这种值，而调用链上没有兜底：api/_middleware.js 与根级中间件都
  // 直接 await getUserFromRequest，未捕获异常会让 Workers 返回 1101，
  // 结果是"带一个坏 cookie 就全站 500"。
  //
  // 解析失败按"没有这个 cookie"处理：宁可降级成未登录，也不能整站崩。
  try {
    return decodeURIComponent(match[1]);
  } catch (e) {
    return null;
  }
}

// Cookie 域名由环境变量 COOKIE_DOMAIN 提供，格式为 .facesworld.gn0.cc。
// 未配置时退回 host-only cookie，适用于本地开发与 Preview 部署。
function getCookieDomain(env) {
  return env && env.COOKIE_DOMAIN ? env.COOKIE_DOMAIN : '';
}

export function makeSetCookie(name, value, maxAgeSec, env) {
  const parts = [
    name + '=' + encodeURIComponent(value),
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=Lax',
    'Max-Age=' + maxAgeSec,
  ];
  const domain = getCookieDomain(env);
  if (domain) parts.push('Domain=' + domain);
  return parts.join('; ');
}

export function makeClearCookie(name, env) {
  const parts = [name + '=', 'Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax', 'Max-Age=0'];
  const domain = getCookieDomain(env);
  if (domain) parts.push('Domain=' + domain);
  return parts.join('; ');
}

function toHex(buffer) {
  const bytes = new Uint8Array(buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    s += bytes[i].toString(16).padStart(2, '0');
  }
  return s;
}

export function randomHex(byteCount) {
  const arr = new Uint8Array(byteCount);
  crypto.getRandomValues(arr);
  return toHex(arr);
}

// PBKDF2 密码哈希。迭代 10 万次、SHA-256、32 字节随机盐。
// 输出 64 位十六进制字符串，与 users.password_hash 比对。
export async function hashPassword(password, saltHex) {
  const enc = new TextEncoder();

  // 盐必须是偶数长度的十六进制。奇数长度时 match 会返回 null（末尾单个
  // 字符不匹配 .{2}），接着 null.map 抛 "Cannot read properties of null"。
  // 当前所有盐都由 randomHex() 生成（偶数长度），但本函数是公开导出的，
  // 直接抛 TypeError 对调用方毫无帮助。
  const saltStr = String(saltHex == null ? '' : saltHex);
  if (!/^[0-9a-f]+$/i.test(saltStr) || saltStr.length % 2 !== 0) {
    throw new Error('密码盐格式不正确（需偶数长度的十六进制）');
  }

  const pairs = saltStr.match(/.{2}/g);
  const salt = new Uint8Array(
    pairs.map(function (h) {
      return parseInt(h, 16);
    }),
  );
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt, iterations: 100000, hash: 'SHA-256' },
    key,
    256,
  );
  return toHex(bits);
}

export function validateUsername(u) {
  if (typeof u !== 'string') return '用户名格式不正确';
  u = u.trim();
  if (u.length < 3 || u.length > 20) return '用户名长度需为 3–20 个字符';
  if (!/^[a-zA-Z0-9_]+$/.test(u)) return '用户名只能包含字母、数字、下划线';
  if (/^\d+$/.test(u)) return '用户名不能是纯数字';
  return null;
}

export function validatePassword(p, username) {
  if (typeof p !== 'string') return '密码格式不正确';
  if (p.length < 8) return '密码至少 8 位';
  if (p.length > 100) return '密码过长';
  if (username && p.toLowerCase() === String(username).toLowerCase()) {
    return '密码不能和用户名相同';
  }
  return null;
}

export async function createSession(env, userId) {
  const token = randomHex(32);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 24 * 3600 * 1000);
  await env.DB.prepare(
    'INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
  )
    .bind(token, userId, now.toISOString(), expires.toISOString())
    .run();
  return token;
}

// 请求级用户缓存
//
// 中间件与路由层各会调用一次 getUserFromRequest。以 request 对象为
// WeakMap 的 key 缓存 Promise，同一请求内仅查询一次 D1。请求结束、
// request 被 GC 回收后缓存自动清理，无需手动维护。
//
// 缓存值为 Promise 而非结果，避免并发调用时重复查询。
const USER_CACHE = new WeakMap();

export async function getUserFromRequest(request, env) {
  if (USER_CACHE.has(request)) {
    return USER_CACHE.get(request);
  }

  const promise = (async function () {
    const token = getCookie(request, 'sid');
    if (!token) return null;
    const row = await env.DB.prepare(
      'SELECT s.token, s.expires_at, u.id, u.username, ' +
        'u.is_owner, u.is_admin, u.mute_until, u.ban_until, u.last_active_at, u.trusted, ' +
        'u.email, u.created_at ' +
        'FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?',
    )
      .bind(token)
      .first();
    if (!row) return null;
    if (new Date(row.expires_at) < new Date()) {
      await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
      return null;
    }

    // 邮箱以 user_emails 表为准。
    //
    // users.email 是历史列：注册与绑邮箱都只写 user_emails，全仓库没有
    // 一处 UPDATE users SET email。而 emailPenaltyStage() 用 user.email
    // 判断"是否已绑定"——于是新用户永远被判为未绑定，注册满 7 天就被
    // 自动限权，绑了邮箱也解不掉（设计意图被完全反转）。
    //
    // 这里统一从新表取，users.email 仅作为兜底（老数据可能只在那儿）。
    let email = row.email || '';
    try {
      const em = await env.DB.prepare(
        'SELECT email FROM user_emails WHERE user_id = ? ORDER BY is_primary DESC, rowid ASC LIMIT 1',
      )
        .bind(row.id)
        .first();
      if (em && em.email) email = em.email;
    } catch (e) {
      // user_emails 表不存在（老环境）时退回 users.email
    }

    const now = Date.now();
    const muteUntil = Number(row.mute_until) || 0;
    const banUntil = Number(row.ban_until) || 0;
    return {
      id: row.id,
      username: row.username,
      is_owner: !!row.is_owner,
      is_admin: !!row.is_admin,
      trusted: !!row.trusted,
      mute_until: muteUntil,
      ban_until: banUntil,
      muted: muteUntil > now,
      banned: banUntil > now,
      lastActiveAt: Number(row.last_active_at) || 0,
      // 邮箱绑定状态与注册时间：供未绑定邮箱的梯度惩罚使用
      email: email,
      created_at: Number(row.created_at) || 0,
    };
  })();

  USER_CACHE.set(request, promise);
  return promise;
}

export async function deleteSession(env, token) {
  await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
}

// 端点样板，减少重复的登录与权限检查
//
// 用法：
//   const r = await requireLogin(request, env);
//   if (r.error) return r.error;
//   const { user } = r;

export async function requireLogin(request, env) {
  const user = await getUserFromRequest(request, env);
  if (!user) return { error: json({ error: '请先登录' }, 401) };
  return { user };
}

export async function requireOwner(request, env) {
  const r = await requireLogin(request, env);
  if (r.error) return r;
  if (!r.user.is_owner) {
    return { error: json({ error: '只有站长可以操作' }, 403) };
  }
  return r;
}

export async function readJsonBody(request) {
  try {
    return { body: await request.json() };
  } catch (e) {
    return { error: json({ error: '请求格式错误' }, 400) };
  }
}

// Content-Length 预检。超过 limitBytes 时返回 413 响应。
export function checkContentLength(request, limitBytes) {
  const cl = request.headers.get('content-length');
  if (cl && parseInt(cl, 10) > limitBytes) {
    return json({ error: '请求过大' }, 413);
  }
  return null;
}

export async function requireModerator(request, env) {
  const r = await requireLogin(request, env);
  if (r.error) return r;
  if (!r.user.is_owner && !r.user.is_admin) {
    return { error: json({ error: '只有管理员或站长可以操作' }, 403) };
  }
  return r;
}
