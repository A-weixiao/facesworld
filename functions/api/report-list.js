// ==============================================================
// functions/api/report-list.js
// GET /api/report-list
// 待处理举报列表（仅管理员/站长）
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);
  if (!user.is_owner && !user.is_admin) {
    return json({ error: '只有管理员或站长可以查看' }, 403);
  }

  try {
    const rows = await env.DB.prepare(
      'SELECT id, comment_id, comment_path, reporter_id, reporter_name, ' +
      'reason, note, created_at FROM comment_reports ' +
      'WHERE status = ? ORDER BY created_at DESC LIMIT 200'
    ).bind('pending').all();

    var list = rows.results || [];

    //  拿评论内容
    if (list.length) {
      var commentIds = list.map(function (r) { return r.comment_id; });
      var ph = commentIds.map(function () { return '?'; }).join(',');
      var stmt = env.DB.prepare(
        'SELECT id, author_id, author, content FROM forum_comments WHERE id IN (' + ph + ')'
      );
      const cRes = await stmt.bind(...commentIds).all();
      var cMap = {};
      (cRes.results || []).forEach(function (c) { cMap[c.id] = c; });

      list = list.map(function (r) {
        var c = cMap[r.comment_id] || {};
        return {
          id: r.id,
          commentId: r.comment_id,
          path: r.comment_path,
          reporter: r.reporter_name,
          reporterId: r.reporter_id,
          reason: r.reason,
          note: r.note,
          createdAt: r.created_at,
          commentAuthor: c.author || null,
          commentAuthorId: c.author_id || null,
          commentContent: c.content || '(评论已删除)'
        };
      });
    }

    return json({ reports: list });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}