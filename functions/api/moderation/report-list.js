// GET /api/moderation/report-list —— 待处理举报列表
// 权限：管理员 / 站长
// 用途：审核页展示待处理举报，附带被举报评论的内容快照

import { requireModerator } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const r = await requireModerator(request, env);
  if (r.error) return r.error;

  try {
    const rows = await env.DB.prepare(
      'SELECT id, comment_id, comment_path, reporter_id, reporter_name, ' +
        'reason, note, created_at FROM comment_reports ' +
        'WHERE status = ? ORDER BY created_at DESC LIMIT 200',
    )
      .bind('pending')
      .all();

    let list = rows.results || [];

    // 一次性查询所有被举报评论，避免逐条查询。
    // 已被删除的评论不会出现在结果中，前端据此显示"(评论已删除)"。
    if (list.length) {
      const commentIds = list.map(function (r) {
        return r.comment_id;
      });
      const ph = commentIds
        .map(function () {
          return '?';
        })
        .join(',');
      const stmt = env.DB.prepare(
        'SELECT id, author_id, author, content FROM forum_comments WHERE id IN (' + ph + ')',
      );
      const cRes = await stmt.bind(...commentIds).all();
      const cMap = {};
      (cRes.results || []).forEach(function (c) {
        cMap[c.id] = c;
      });

      list = list.map(function (r) {
        const c = cMap[r.comment_id] || {};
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
          commentContent: c.content || '(评论已删除)',
        };
      });
    }

    return json({ reports: list });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
