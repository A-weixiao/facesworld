// GET /api/meta/sandbox-stats —— 沙盒站首页使用的统计
// 权限：公开
//
// 返回两部分：
//   my      当前登录用户的个人统计。未登录时为 null
//   recent  全站最近更新的 10 条草稿

import { json, getUserFromRequest } from '../../_lib/auth.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);

  try {
    let my = null;
    if (user) {
      // 按状态分组统计草稿数
      const draftsRes = await env.DB.prepare(
        'SELECT status, COUNT(*) AS c FROM drafts WHERE author_id = ? GROUP BY status',
      )
        .bind(user.id)
        .all();

      const byStatus = { revision: 0, pending: 0, ready: 0 };
      let total = 0;
      (draftsRes.results || []).forEach(function (row) {
        const s = row.status || 'revision';
        byStatus[s] = row.c;
        total += row.c;
      });

      // 已发布至 pages 表的数量
      const pubRes = await env.DB.prepare('SELECT COUNT(*) AS c FROM pages WHERE author_id = ?')
        .bind(user.id)
        .first();

      my = {
        drafts: {
          total: total,
          revision: byStatus.revision,
          pending: byStatus.pending,
          ready: byStatus.ready,
        },
        published: (pubRes && pubRes.c) || 0,
      };
    }

    // 全站最近更新的 10 条草稿
    const recentRes = await env.DB.prepare(
      'SELECT path, title, author, author_id, date, status FROM drafts ORDER BY date DESC LIMIT 10',
    ).all();

    const recent = (recentRes.results || []).map(function (r) {
      return {
        path: r.path,
        title: r.title || r.path,
        author: r.author || '',
        authorId: r.author_id != null ? r.author_id : null,
        date: r.date || '',
        status: r.status || 'revision',
      };
    });

    return json({ my: my, recent: recent });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
