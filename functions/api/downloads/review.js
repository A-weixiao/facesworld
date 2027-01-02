// POST /api/downloads/review
// { id, decision: 'approve' | 'reject' }
import { requireModerator } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { logAction } from '../../_lib/admin-log.js';

export async function onRequest(context) {
  const { request, env } = context;
  const r = await requireModerator(request, env); // 管理员或站长
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;

  const { id, decision } = b.body;
  if (!id || !['approve', 'reject'].includes(decision)) {
    return json({ error: '参数错误' }, 400);
  }

  const status = decision === 'approve' ? 'approved' : 'rejected';

  try {
    await env.DB.prepare('UPDATE downloads SET status = ? WHERE id = ?').bind(status, id).run();

    await logAction(env, user, {
      action: 'download_review',
      targetType: 'download',
      targetId: id,
      details: { decision },
    });

    return json({ success: true, status });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
