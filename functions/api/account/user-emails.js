// GET    /api/account/user-emails              列出当前账号已绑定的所有邮箱
// POST   /api/account/user-emails  { email, code, password } 绑定一个新邮箱
// DELETE /api/account/user-emails  { email, password }       解绑一个邮箱（至少保留一个）
// 权限：登录用户且近期验证过密码或 GitHub 身份
//
// pages Functions 按文件名映射路由，所以这个文件必须独立存在——
// 不能靠 bind-email.js 兼任 /api/account/user-emails。
//
// /api/account/bind-email 保留为兼容入口（早期前端只调它），两者共用
// _lib/user-emails.js 的存储层，行为一致。

import { requireLogin } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { verifyAccountReauthentication } from '../../_lib/account-reauth.js';
import { safeErrorText } from '../../_lib/util.js';
import { checkRateLimit } from '../../_lib/ratelimit.js';
import {
  listUserEmails,
  addUserEmail,
  removeUserEmail,
  isEmailTaken,
  maskEmail,
} from '../../_lib/user-emails.js';

function toWire(list) {
  return list.map(function (x) {
    return {
      email: x.email,
      masked: maskEmail(x.email),
      isPrimary: x.isPrimary,
      createdAt: x.createdAt,
    };
  });
}

// ---------- GET：列出 ----------

export async function onRequestGet(context) {
  const { request, env } = context;
  const r = await requireLogin(request, env);
  if (r.error) return r.error;

  try {
    const list = await listUserEmails(env, r.user.id);
    return json({ emails: toWire(list) });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

// ---------- POST：绑定 ----------

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const rl = await checkRateLimit(
    env,
    'account-email-change:' + user.id,
    60 * 60 * 1000,
    10,
    context,
  );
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

  const reauth = await verifyAccountReauthentication(request, env, user.id, b.body.password);
  if (!reauth.ok) return json({ error: reauth.error }, 401);

  if (await isEmailTaken(env, email, user.id)) {
    return json({ error: '该邮箱已被其他账号绑定' }, 409);
  }

  const mine = await listUserEmails(env, user.id);
  if (mine.some((x) => x.email === email)) {
    return json({ error: '你已经绑定了这个邮箱' }, 409);
  }

  const expected = await env.EMAIL_KV.get(`code:bind:${email}`);
  if (!expected) {
    return json({ error: '验证码已过期，请重新获取' }, 401);
  }
  if (expected !== code) {
    return json({ error: '验证码不正确' }, 401);
  }

  const added = await addUserEmail(env, user.id, email);
  if (!added.ok) {
    return json({ error: added.reason || '绑定失败' }, 409);
  }

  await env.EMAIL_KV.delete(`code:bind:${email}`);

  const list = await listUserEmails(env, user.id);
  return json({ success: true, email: email, emails: toWire(list) });
}

// ---------- DELETE：解绑 ----------

export async function onRequestDelete(context) {
  const { request, env } = context;
  const r = await requireLogin(request, env);
  if (r.error) return r.error;

  const rl = await checkRateLimit(
    env,
    'account-email-change:' + r.user.id,
    60 * 60 * 1000,
    10,
    context,
  );
  if (!rl.ok) {
    return json({ error: '操作过于频繁，请稍后再试' }, 429);
  }

  const b = await readJsonBody(request);
  if (b.error) return b.error;

  const email = String(b.body.email || '').trim();
  if (!email) return json({ error: '缺少邮箱' }, 400);

  const reauth = await verifyAccountReauthentication(request, env, r.user.id, b.body.password);
  if (!reauth.ok) return json({ error: reauth.error }, 401);

  const result = await removeUserEmail(env, r.user.id, email);
  if (!result.ok) {
    return json({ error: result.reason || '解绑失败' }, 409);
  }

  const list = await listUserEmails(env, r.user.id);
  return json({ success: true, emails: toWire(list) });
}

// Pages 兼容入口：本站在当前部署形态下只注册 onRequest / onRequestGet，
// 仅导出 onRequestPost 的路由会 404。这里按方法分发。
export async function onRequest(context) {
  const method = String((context.request && context.request.method) || '').toUpperCase();
  if (method === 'GET') return onRequestGet(context);
  if (method === 'DELETE') return onRequestDelete(context);
  return onRequestPost(context);
}
