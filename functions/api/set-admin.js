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
