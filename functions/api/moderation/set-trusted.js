// POST /api/moderation/set-trusted  { targetId, trusted }
// 权限：仅站长
// 用途：标记或取消标记用户为"被信任"
//
// 被信任用户修改个人简介时可绕过 HTML 与 CSS 白名单过滤。

import { requireOwner } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { logAction } from '../../_lib/admin-log.js';

export async function onRequest(context) {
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
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
