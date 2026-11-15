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
