// ==============================================================
// functions/_lib/auth.js
// 账号系统公共函数
// 注意：下划线开头的目录不会被当成路由，只作为共享模块
// ==============================================================

export const SESSION_DAYS = 30;

export function json(obj, status, extraHeaders) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8'
    }, extraHeaders || {})
  });
}

export function getCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  const match = header.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return match ? decodeURIComponent(match[1]) : null;
}

export function makeSetCookie(name, value, maxAgeSec) {
  return [
    name + '=' + encodeURIComponent(value),
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=Lax',
    'Max-Age=' + maxAgeSec
  ].join('; ');
}

export function makeClearCookie(name) {
  return name + '=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0';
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

export async function hashPassword(password, saltHex) {
  const enc = new TextEncoder();
  const pairs = saltHex.match(/.{2}/g);
  const salt = new Uint8Array(pairs.map(function(h) { return parseInt(h, 16); }));
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt, iterations: 100000, hash: 'SHA-256' },
    key,
    256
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
export function validatePassword(p) {
  if (typeof p !== 'string') return '密码格式不正确';
  if (p.length < 6) return '密码至少 6 位';
  if (p.length > 100) return '密码过长';
  return null;
}

export async function createSession(env, userId) {
  const token = randomHex(32);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 24 * 3600 * 1000);
  await env.DB.prepare(
    'INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
  ).bind(token, userId, now.toISOString(), expires.toISOString()).run();
  return token;
}

export async function getUserFromRequest(request, env) {
  const token = getCookie(request, 'sid');
  if (!token) return null;
  const row = await env.DB.prepare(
    'SELECT s.token, s.expires_at, u.id, u.username, ' +
    'u.is_owner, u.is_admin, u.mute_until, u.ban_until, u.last_active_at, u.trusted ' +
    'FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?'
  ).bind(token).first();
  if (!row) return null;
  if (new Date(row.expires_at) < new Date()) {
    await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
    return null;
  }
  const now = Date.now();
  const muteUntil = Number(row.mute_until) || 0;
  const banUntil  = Number(row.ban_until)  || 0;
  return {
    id: row.id,
    username: row.username,
    is_owner: !!row.is_owner,
    is_admin: !!row.is_admin,
    trusted: !!row.trusted,
    mute_until: muteUntil,
    ban_until: banUntil,
    muted:  muteUntil > now,
    banned: banUntil > now,
    lastActiveAt: Number(row.last_active_at) || 0
  };
}

export async function deleteSession(env, token) {
  await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
}

export function formatJsonArray(arr) {
  if (!Array.isArray(arr) || arr.length === 0) {
    return '[]\n';
  }
  return '[\n' +
    arr.map(function(item) {
      return '  ' + JSON.stringify(item);
    }).join(',\n') +
    '\n]\n';
}