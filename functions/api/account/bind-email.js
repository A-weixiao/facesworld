// GET    /api/account/user-emails            列出当前账号已绑定的所有邮箱
// POST   /api/account/bind-email  { email, code, password } 绑定一个新邮箱
// DELETE /api/account/user-emails { email, password }        解绑一个邮箱（至少保留一个）
// 权限：登录用户且近期验证过密码或 GitHub 身份
//
// 数据存储见 _lib/user-emails.js：优先 user_emails 表，回退 users.email。
// 验证码由 /api/account/send-email-code 且 purpose=bind 生成。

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

// ---------- GET：列出邮箱 ----------

export async function onRequestGet(context) {
  const { request, env } = context;
  const r = await requireLogin(request, env);
  if (r.error) return r.error;

  try {
    const list = await listUserEmails(env, r.user.id);
    return json({
      emails: list.map(function (x) {
        return {
          email: x.email,
          masked: maskEmail(x.email),
          isPrimary: x.isPrimary,
          createdAt: x.createdAt,
        };
      }),
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

// ---------- POST：绑定 ----------

async function handleBind(context) {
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

  // 已被别的账号占用？
  if (await isEmailTaken(env, email, user.id)) {
    return json({ error: '该邮箱已被其他账号绑定' }, 409);
  }

  // 已绑在自己名下就不重复加
  const mine = await listUserEmails(env, user.id);
  if (mine.some((x) => x.email === email)) {
    return json({ error: '你已经绑定了这个邮箱' }, 409);
  }

  // 校验验证码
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
  return json({
    success: true,
    email: email,
    emails: list.map((x) => ({
      email: x.email,
      masked: maskEmail(x.email),
      isPrimary: x.isPrimary,
    })),
  });
}

export async function onRequestPost(context) {
  return handleBind(context);
}

// ---------- DELETE：解绑 ----------

export async function onRequestDelete(context) {
  const { request, env } = context;
  const r = await requireLogin(request, env);
  if (r.error) return r.error;

  const b = await readJsonBody(request);
  if (b.error) return b.error;

  const email = String(b.body.email || '').trim();
  if (!email) return json({ error: '缺少邮箱' }, 400);

  const result = await removeUserEmail(env, r.user.id, email);
  if (!result.ok) {
    return json({ error: result.reason || '解绑失败' }, 409);
  }

  const list = await listUserEmails(env, r.user.id);
  return json({
    success: true,
    emails: list.map((x) => ({
      email: x.email,
      masked: maskEmail(x.email),
      isPrimary: x.isPrimary,
    })),
  });
}

// Pages 兼容入口：本站在当前部署形态下只注册 onRequest / onRequestGet，
// 仅导出 onRequestPost 的路由会 404。这里按方法分发。
export async function onRequest(context) {
  const method = String((context.request && context.request.method) || '').toUpperCase();
  if (method === 'GET') return onRequestGet(context);
  if (method === 'DELETE') return onRequestDelete(context);
  return onRequestPost(context);
}
