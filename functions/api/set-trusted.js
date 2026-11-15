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
