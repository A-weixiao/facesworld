// GET /api/moderation/report-stats
// 权限：管理员 / 站长
// 用途：按被举报次数排序，展示被举报最多的用户，用于识别重复违规
//
// 统计维度：total 总数，pending 待处理，deleted 已删除，ignored 已忽略。
// "被举报次数多但均被忽略"可能是争议内容；"被举报次数多且已删除占比高"
// 可作为升级处置的依据。

import { requireModerator } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const r = await requireModerator(request, env);
  if (r.error) return r.error;

  try {
    const rows = await env.DB.prepare(
      'SELECT ' +
        '  cr.comment_author_id AS author_id, ' +
        '  cr.comment_author_name AS author_name_snapshot, ' +
        '  COUNT(*) AS total, ' +
        '  SUM(CASE WHEN cr.status = ? THEN 1 ELSE 0 END) AS pending, ' +
        '  SUM(CASE WHEN cr.status = ? THEN 1 ELSE 0 END) AS deleted, ' +
        '  SUM(CASE WHEN cr.status = ? THEN 1 ELSE 0 END) AS ignored, ' +
        '  MAX(cr.created_at) AS last_at, ' +
        '  MIN(cr.created_at) AS first_at ' +
        'FROM comment_reports cr ' +
        'WHERE cr.comment_author_id IS NOT NULL ' +
        'GROUP BY cr.comment_author_id ' +
        'HAVING COUNT(*) >= 1 ' +
        'ORDER BY total DESC, last_at DESC ' +
        'LIMIT 100',
    )
      .bind('pending', 'deleted', 'ignored')
      .all();

    const list = rows.results || [];

    // 以当前用户名覆盖快照，用户改名后仍显示当前名。
    // 无法查到的用户视为已注销，前端渲染为 de-registered。
    const ids = list
      .map(function (x) {
        return x.author_id;
      })
      .filter(function (x) {
        return x != null;
      });
    const nameMap = {};
    if (ids.length) {
      const ph = ids
        .map(function () {
          return '?';
        })
        .join(',');
      const uRes = await env.DB.prepare(
        'SELECT id, username, is_admin, is_owner FROM users WHERE id IN (' + ph + ')',
      )
        .bind(...ids)
        .all();
      (uRes.results || []).forEach(function (u) {
        nameMap[u.id] = { username: u.username, is_admin: !!u.is_admin, is_owner: !!u.is_owner };
      });
    }

    const stats = list.map(function (x) {
      const live = nameMap[x.author_id] || null;
      return {
        authorId: x.author_id,
        username: live ? live.username : null,
        usernameSnapshot: x.author_name_snapshot || null,
        isAdmin: live ? live.is_admin : false,
        isOwner: live ? live.is_owner : false,
        deleted: !live,
        total: x.total,
        pending: x.pending || 0,
        deletedCount: x.deleted || 0,
        ignored: x.ignored || 0,
        lastAt: x.last_at,
        firstAt: x.first_at,
      };
    });

    return json({ stats: stats });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
