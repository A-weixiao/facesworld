// GET /api/sandbox-stats
// 沙盒站主页用。返回：
//   my     —— 当前用户自己的统计（未登录为 null）
//   recent —— 全站最近更新的草稿（10 条）

import { json, getUserFromRequest } from '../_lib/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);

  try {
    let my = null;
    if (user) {
      const draftsRes = await env.DB.prepare(
        'SELECT status, COUNT(*) AS c FROM drafts WHERE author_id = ? GROUP BY status'
      ).bind(user.id).all();

      const byStatus = { revision: 0, pending: 0, ready: 0 };
      let total = 0;
      (draftsRes.results || []).forEach(function (row) {
        const s = row.status || 'revision';
        byStatus[s] = row.c;
        total += row.c;
      });

      const pubRes = await env.DB.prepare(
        'SELECT COUNT(*) AS c FROM pages WHERE author_id = ?'
      ).bind(user.id).first();

      my = {
        drafts: {
          total: total,
          revision: byStatus.revision,
          pending: byStatus.pending,
          ready: byStatus.ready
        },
        published: (pubRes && pubRes.c) || 0
      };
    }

    // 最近更新的草稿（全站）
    const recentRes = await env.DB.prepare(
      'SELECT path, title, author, author_id, date, status FROM drafts ORDER BY date DESC LIMIT 10'
    ).all();

    const recent = (recentRes.results || []).map(function (r) {
      return {
        path: r.path,
        title: r.title || r.path,
        author: r.author || '',
        authorId: r.author_id != null ? r.author_id : null,
        date: r.date || '',
        status: r.status || 'revision'
      };
    });

    return json({ my: my, recent: recent });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}