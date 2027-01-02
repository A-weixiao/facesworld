// GET /api/meta/sandbox-stats —— 沙盒站首页使用的统计
// 权限：公开
//
// 返回两部分：
//   my      当前登录用户的个人统计。未登录时为 null
//   recent  全站最近更新的 10 条草稿
//
// 统计口径一律取「真实情况」，不看 drafts 表里那个从创建起就写死、
// 之后再没人更新的 status 列 —— 那一列的存在本身已经误导过两次统计
// （「待审」恒为 0、每张卡片都显示「修改中」）。真实位置是这样分的：
//
//   drafts/xxx.html   + drafts 表有行      → 「修改中」（还没进审核队列）
//   draft_reviews 有该 path 的 pending 行  → 「待审」
//   pages 表有行（草稿行已删）             → 「已发布」
//
// 注意「已发布」是搬家而非改状态：publishDraft 会删掉 drafts 表和草稿
// 文件，所以一篇稿子在任一时刻只可能处在上面三种位置之一。

import { getUserFromRequest } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);

  try {
    let my = null;
    if (user) {
      // 我的草稿总数：就是 drafts 表里属于我的行数
      const totalRes = await env.DB.prepare(
        'SELECT COUNT(*) AS c FROM drafts WHERE author_id = ?',
      )
        .bind(user.id)
        .first();
      const total = (totalRes && totalRes.c) || 0;

      // 「待审」查 draft_reviews，不查 drafts.status。
      // 同一个草稿有多条 pending 记录时只算一次。
      const pendingRes = await env.DB.prepare(
        "SELECT COUNT(DISTINCT draft_path) AS c FROM draft_reviews " +
          "WHERE status = 'pending' AND draft_path IN " +
          '(SELECT path FROM drafts WHERE author_id = ?)',
      )
        .bind(user.id)
        .first();
      const pending = (pendingRes && pendingRes.c) || 0;

      // 已发布至 pages 表的数量（草稿已被删，只剩 pages 这一行）
      const pubRes = await env.DB.prepare('SELECT COUNT(*) AS c FROM pages WHERE author_id = ?')
        .bind(user.id)
        .first();
      const published = (pubRes && pubRes.c) || 0;

      my = {
        drafts: {
          total: total,
          // 「修改中」= 还没进审核队列的草稿数
          revision: total - pending,
          pending: pending,
        },
        published: published,
      };
    }

    // 全站最近更新的 10 条草稿
    //
    // 不查 drafts.status：那一列恒为 'revision'，拿来当徽章会让每一行
    // 都显示「修改中」，用户看不出哪篇在审。
    const recentRes = await env.DB.prepare(
      'SELECT path, title, author, author_id, date FROM drafts ORDER BY date DESC LIMIT 10',
    ).all();

    const rawRecent = recentRes.results || [];

    // 把审核状态并进来（来源是 draft_reviews，不是 drafts.status）
    const recentPaths = rawRecent.map(function (r) {
      return r.path;
    });
    const pendingSet = {};
    if (recentPaths.length) {
      try {
        const ph = recentPaths
          .map(function () {
            return '?';
          })
          .join(',');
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
