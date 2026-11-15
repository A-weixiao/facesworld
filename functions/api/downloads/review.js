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
    await env.DB.prepare('UPDATE downloads SET status = ? WHERE id = ?').bind(status, id).run();

    await logAction(env, user, {
      action: 'download_review',
      targetType: 'download',
      targetId: id,
      details: { decision },
    });

    return json({ success: true, status });
  } catch (e) {
    return json({ error: e.message }, 500);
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
