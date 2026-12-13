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

      let total = 0;
      (draftsRes.results || []).forEach(function (row) {
        total += row.c;
      });

      // 「待审」要查 draft_reviews，不能看 drafts.status。
      //
      // drafts.status 只会是 'revision'（创建时写死），审核状态根本不在那张表 ——
      // 它落在 draft_reviews.status。原先这里按 drafts.status 分组统计 pending，
      // 结果「待审」永远是 0，与事实不符。
      //
      // 这里的口径：该用户当前处于待审的草稿条数（同一个草稿有多条 pending
      // 记录时只算一次）。
      const pendingRes = await env.DB.prepare(
        "SELECT COUNT(DISTINCT draft_path) AS c FROM draft_reviews " +
          "WHERE status = 'pending' AND draft_path IN " +
          '(SELECT path FROM drafts WHERE author_id = ?)',
      )
        .bind(user.id)
        .first();

      // 已发布至 pages 表的数量
      const pubRes = await env.DB.prepare('SELECT COUNT(*) AS c FROM pages WHERE author_id = ?')
        .bind(user.id)
        .first();

      my = {
        drafts: {
          total: total,
          // 「修改中」= 还没进审核队列的草稿数
          revision: total - ((pendingRes && pendingRes.c) || 0),
          pending: (pendingRes && pendingRes.c) || 0,
        },
        published: (pubRes && pubRes.c) || 0,
      };
    }

    // 全站最近更新的 10 条草稿
    const recentRes = await env.DB.prepare(
      'SELECT path, title, author, author_id, date, status FROM drafts ORDER BY date DESC LIMIT 10',
    ).all();

    const rawRecent = recentRes.results || [];

    // 把审核状态并进来。drafts.status 恒为 revision，直接拿来当徽章会
    // 让每一行都显示「修改中」—— 用户看不出哪篇在审。
    const recentPaths = rawRecent.map(function (r) {
      return r.path;
    });
    const pendingSet = {};
    if (recentPaths.length) {
      try {
        const ph = recentPaths.map(function () {
          return '?';
        }).join(',');
        const pr = await env.DB.prepare(
          'SELECT DISTINCT draft_path FROM draft_reviews ' +
            "WHERE status = 'pending' AND draft_path IN (" +
            ph +
            ')',
        )
          .bind.apply(null, recentPaths)
          .all();
        (pr.results || []).forEach(function (row) {
          pendingSet[row.draft_path] = 1;
        });
      } catch (e) {
        // 查不到审核状态不影响列表本身，退化为全部 revision
        console.warn('[sandbox-stats] 查审核状态失败:', e && e.message);
      }
    }

    const recent = rawRecent.map(function (r) {
      return {
        path: r.path,
        title: r.title || r.path,
        author: r.author || '',
        authorId: r.author_id != null ? r.author_id : null,
        date: r.date || '',
        // 真实状态：在审 → pending，否则 → revision
        status: pendingSet[r.path] ? 'pending' : 'revision',
      };
    });

    return json({ my: my, recent: recent });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
