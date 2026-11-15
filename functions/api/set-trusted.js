// POST /api/set-trusted  { targetId, trusted }
// 权限：仅站长
// 用途：标记或取消标记用户为"被信任"
//
// 被信任用户修改个人简介时可绕过 HTML 与 CSS 白名单过滤。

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

  const targetId = Number(body.targetId);
  const trusted = !!body.trusted;

  if (!Number.isFinite(targetId) || targetId <= 0 || targetId !== Math.floor(targetId)) {
    return json({ error: '用户 ID 不正确' }, 400);
  }
  if (targetId === user.id) {
    return json({ error: '不能对自己操作' }, 400);
  }

  const target = await env.DB.prepare('SELECT id, username, is_owner FROM users WHERE id = ?')
    .bind(targetId)
    .first();
  if (!target) return json({ error: '用户不存在' }, 404);
  if (target.is_owner) return json({ error: '不能对站长操作' }, 403);

  try {
    await env.DB.prepare('UPDATE users SET trusted = ? WHERE id = ?')
      .bind(trusted ? 1 : 0, targetId)
      .run();

    await logAction(env, user, {
      action: 'set_trusted',
      targetType: 'user',
      targetId: String(targetId),
      targetName: target.username,
      details: { trusted: trusted },
    });

    return json({ success: true, trusted: trusted });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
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
