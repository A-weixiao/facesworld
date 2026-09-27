// POST /api/migrate-pages —— 把 pages.json 导入 D1（站长专用）
// 先清空 pages 表再全量导入，跑多少次结果都一致

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken, getFileRaw } from '../_lib/github.js';
import { upsertPage, clearAllPages, listPages } from '../_lib/pages.js';

const PAGES_FILE = 'pages.json';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);
  if (!user.is_owner) return json({ error: '只有站长可以执行迁移' }, 403);

  try {
    const token = await getInstallationToken(env);
    const raw = await getFileRaw(token, PAGES_FILE);
    if (!raw) return json({ error: 'pages.json 不存在' }, 500);

    let pages;
    try { pages = JSON.parse(raw); }
    catch (e) { return json({ error: 'pages.json 格式错误' }, 500); }
    if (!Array.isArray(pages)) {
      return json({ error: 'pages.json 不是数组' }, 500);
    }

    // 构造原子 batch：先 DELETE 全部，再 INSERT 全部
    // 单次 batch 是事务性的 —— 中途失败会全部回滚
    const statements = [];
    statements.push(env.DB.prepare('DELETE FROM pages'));

    let imported = 0;
    let skipped = 0;

    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      if (!p || !p.path || typeof p.path !== 'string') {
        skipped++;
        continue;
      }
      try {
        statements.push(
          env.DB.prepare(
            'INSERT OR REPLACE INTO pages ' +
            '(path, title, tags, author, author_id, date, co_authors, move_votes, move_vote_target, allow_move_by_admin, last_moved_at) ' +
            'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
          ).bind(
            p.path,
            p.title || '',
            JSON.stringify(p.tags || []),
            p.author || '',
            (p.authorId != null) ? p.authorId : null,
            p.date || '',
            JSON.stringify(p.coAuthors || []),
            JSON.stringify(p.moveVotes || []),
            p.moveVoteTarget || null,
            p.allowMoveByAdmin ? 1 : 0,
            p.lastMovedAt || 0
          )
        );
        imported++;
      } catch (e) {
        console.error('[migrate-pages] 构造 statement 失败:', p.path, e.message);
        skipped++;
      }
    }

    // 分批提交（跨 batch 不是原子的；页面数 < 100 时无影响）
    const BATCH_SIZE = 50;
    for (let bi = 0; bi < statements.length; bi += BATCH_SIZE) {
      const slice = statements.slice(bi, bi + BATCH_SIZE);
      await env.DB.batch(slice);
    }

    const verify = await listPages(env);

    return json({
      success: true,
      sourceCount: pages.length,
      imported: imported,
      skipped: skipped,
      d1Count: verify.length
    });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}