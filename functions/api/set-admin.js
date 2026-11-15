// POST /api/set-admin  { username, admin }
// 权限：仅站长
// 用途：任命或撤销管理员

import { json, requireOwner, readJsonBody } from '../_lib/auth.js';
import { logAction } from '../_lib/admin-log.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireOwner(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const targetUsername = (body.username || '').trim();
  const admin = !!body.admin;

  if (!targetUsername) return json({ error: '缺少目标用户名' }, 400);

  const target = await env.DB.prepare('SELECT id, is_owner FROM users WHERE username = ?')
    .bind(targetUsername)
    .first();

  if (!target) return json({ error: '用户不存在' }, 404);
  if (target.is_owner) {
    return json({ error: '不能修改站长的权限' }, 400);
  }

  try {
    await env.DB.prepare('UPDATE users SET is_admin = ? WHERE id = ?')
      .bind(admin ? 1 : 0, target.id)
      .run();

    await logAction(env, user, {
      action: 'set_admin',
      targetType: 'user',
      targetId: String(target.id),
      targetName: targetUsername,
      details: { admin: admin },
    });
  } catch (e) {
    return json({ error: '更新失败：' + e.message }, 500);
  }

  return json({ success: true, username: targetUsername, is_admin: admin });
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
