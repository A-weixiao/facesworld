// POST /api/transfer-owner  { username, password }
// 权限：仅现任站长
// 限流：按用户，每小时 3 次
// 用途：站长将身份转交给指定用户。原站长降为旧站长。
//
// 身份变更通过 batch 保证原子性。接替完成后，原站长 is_owner 置 0、
// former_owner 置 1、is_admin 置 1（旧站长权限等同管理员）。

import { json, requireLogin, readJsonBody, hashPassword } from '../_lib/auth.js';
import { checkRateLimit } from '../_lib/ratelimit.js';
import { logAction } from '../_lib/admin-log.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const rl = await checkRateLimit(env, 'xferowner:' + user.id, 60 * 60 * 1000, 3);
  if (!rl.ok) {
    return json({ error: '操作过于频繁，请 1 小时后再试' }, 429);
  }

  const caller = await env.DB.prepare(
    'SELECT is_owner, password_hash, password_salt FROM users WHERE id = ?',
  )
    .bind(user.id)
    .first();
  if (!caller || !caller.is_owner) {
    return json({ error: '只有站长可以接替身份' }, 403);
  }

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const targetUsername = (body.username || '').trim();
  const password = body.password || '';

  if (!targetUsername) return json({ error: '缺少目标用户名' }, 400);
  if (!password) return json({ error: '请输入密码' }, 400);

  const hash = await hashPassword(password, caller.password_salt);
  if (hash !== caller.password_hash) {
    return json({ error: '密码错误' }, 401);
  }

  const target = await env.DB.prepare('SELECT id, is_owner FROM users WHERE username = ?')
    .bind(targetUsername)
    .first();

  if (!target) return json({ error: '用户不存在' }, 404);
  if (target.is_owner) return json({ error: '对方已经是站长' }, 400);
  if (target.id === user.id) return json({ error: '不能接替给自己' }, 400);

  try {
    // batch 保证两条 UPDATE 在同一事务内执行
    await env.DB.batch([
      env.DB.prepare(
        'UPDATE users SET is_owner = 1, former_owner = 0, is_admin = 0 WHERE id = ?',
      ).bind(target.id),
      env.DB.prepare(
        'UPDATE users SET is_owner = 0, former_owner = 1, is_admin = 1 WHERE id = ?',
      ).bind(user.id),
    ]);

    await logAction(env, user, {
      action: 'owner_transfer',
      targetType: 'user',
      targetId: String(target.id),
      targetName: targetUsername,
      details: { formerOwner: user.username },
    });
  } catch (e) {
    return json({ error: '接替失败：' + e.message }, 500);
  }

  return json({
    success: true,
    newOwner: targetUsername,
    formerOwner: user.username,
  });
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
