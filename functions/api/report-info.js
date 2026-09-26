// ==============================================================
// functions/api/report-info.js
// GET /api/report-info?id=r-xxx
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const url = new URL(request.url);
  const id = (url.searchParams.get('id') || '').trim();
  if (!/^r-[a-zA-Z0-9\-]+$/.test(id)) {
    return json({ error: 'ID 不合法' }, 400);
  }

  try {
    const report = await env.DB.prepare(
      'SELECT * FROM comment_reports WHERE id = ?'
    ).bind(id).first();

    if (!report) return json({ error: '举报记录不存在' }, 404);

    const isModerator = user.is_owner || user.is_admin;
    const isReporter = report.reporter_id === user.id;

    if (!isModerator && !isReporter) {
      return json({ forbidden: true });
    }

    const comment = await env.DB.prepare(
      'SELECT id, author_id, author, content, date_str FROM forum_comments WHERE id = ?'
    ).bind(report.comment_id).first();

    return json({
      id: report.id,
      commentId: report.comment_id,
      path: report.comment_path,
      reporter: report.reporter_name,
      reporterId: report.reporter_id,
      reason: report.reason,
      note: report.note,
      status: report.status,
      createdAt: report.created_at,
      decidedAt: report.handled_at,
      decidedBy: report.handled_by,
      comment: comment ? {
        id: comment.id,
        authorId: comment.author_id,
        author: comment.author,
        content: comment.content,
        date: comment.date_str
      } : null,
      canDecide: isModerator && report.status === 'pending'
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}