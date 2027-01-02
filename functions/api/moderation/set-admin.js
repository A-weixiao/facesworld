// POST /api/moderation/set-admin  { username, admin }
// 权限：仅站长
// 用途：任命或撤销管理员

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
    return json({ error: '更新失败：' + safeErrorText(e) }, 500);
  }

  return json({ success: true, username: targetUsername, is_admin: admin });
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
