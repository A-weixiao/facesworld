// POST /api/downloads/review
// { id, decision: 'approve' | 'reject' }
import { json, requireModerator, readJsonBody } from '../../_lib/auth.js';
import { logAction } from '../../_lib/admin-log.js';

export async function onRequestPost(context) {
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
    await env.DB.prepare("UPDATE downloads SET status = ? WHERE id = ?").bind(status, id).run();
    
    await logAction(env, user, {
      action: 'download_review',
      targetType: 'download',
      targetId: id,
      details: { decision }
    });

    return json({ success: true, status });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}