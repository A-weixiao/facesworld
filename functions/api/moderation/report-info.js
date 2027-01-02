// GET /api/moderation/report-info?id=r-xxx
// 权限：举报人本人 / 管理员 / 站长
// 用途：查询单条举报的详情，含被举报评论的快照

import { requireLogin } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const url = new URL(request.url);
  const id = (url.searchParams.get('id') || '').trim();
  if (!/^r-[a-zA-Z0-9\-]+$/.test(id)) {
    return json({ error: 'ID 不合法' }, 400);
  }

  try {
    const report = await env.DB.prepare('SELECT * FROM comment_reports WHERE id = ?')
      .bind(id)
      .first();

    if (!report) return json({ error: '举报记录不存在' }, 404);

    const isModerator = user.is_owner || user.is_admin;
    const isReporter = report.reporter_id === user.id;

    if (!isModerator && !isReporter) {
      return json({ forbidden: true });
    }

    // 查询被举报评论。评论可能已被删除，此时 comment 返回 null，
    // 前端据此展示"评论已被删除"。
    const comment = await env.DB.prepare(
      'SELECT id, author_id, author, content, date_str FROM forum_comments WHERE id = ?',
    )
      .bind(report.comment_id)
      .first();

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
      comment: comment
        ? {
            id: comment.id,
            authorId: comment.author_id,
            author: comment.author,
            content: comment.content,
            date: comment.date_str,
          }
        : null,
      canDecide: isModerator && report.status === 'pending',
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
