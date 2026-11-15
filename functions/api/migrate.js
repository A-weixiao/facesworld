// POST /api/migrate  { type: 'drafts' | 'pages' | 'forums' }
// 权限：仅站长
// 用途：将对应 JSON 文件一次性导入 D1。用于历史数据迁移。
//
//   drafts / pages  先清空表再全量导入，多次执行结果一致
//   forums          INSERT OR IGNORE 逐条导入，成功后把 forums.json
//                   重命名备份

import { getUserFromRequest, json } from '../_lib/auth.js';
import { logAction } from '../_lib/admin-log.js';
import {
  getInstallationToken,
  getFileRaw,
  getFileMeta,
  putFile,
  deleteFile,
} from '../_lib/github.js';
import { listPages } from '../_lib/pages.js';
import { upsertDraft, clearAllDrafts, listDrafts } from '../_lib/drafts.js';

const PAGES_FILE = 'json/pages.json';
const DRAFTS_FILE = 'json/drafts.json';
const FORUM_FILE = 'json/forums.json';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);
  if (!user.is_owner) return json({ error: '只有站长可以执行迁移' }, 403);

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: '请求格式错误' }, 400);
  }

  const type = String(body.type || '').trim();
  if (type !== 'drafts' && type !== 'pages' && type !== 'forums') {
    return json({ error: 'type 必须是 drafts / pages / forums' }, 400);
  }

  await logAction(env, user, {
    action: 'migrate',
    targetType: 'system',
    targetId: type,
    details: { type: type },
  });

  if (type === 'drafts') return migrateDrafts(context);
  if (type === 'pages') return migratePages(context);
  return migrateForums(context);
}

async function migrateDrafts(context) {
  const { env } = context;
  try {
    const token = await getInstallationToken(env);
    const raw = await getFileRaw(token, DRAFTS_FILE);
    if (!raw) return json({ error: 'drafts.json 不存在' }, 500);

    let drafts;
    try {
      drafts = JSON.parse(raw);
    } catch (e) {
      return json({ error: 'drafts.json 格式错误' }, 500);
    }
    if (!Array.isArray(drafts)) return json({ error: 'drafts.json 不是数组' }, 500);

    await clearAllDrafts(env);

    let imported = 0;
    let skipped = 0;

    for (let i = 0; i < drafts.length; i++) {
      const d = drafts[i];
      if (!d || !d.path || typeof d.path !== 'string') {
        skipped++;
        continue;
      }
      try {
        await upsertDraft(env, d);
        imported++;
      } catch (e) {
        console.error('[migrate-drafts] upsert 失败:', d.path, e.message);
        skipped++;
      }
    }

    const verify = await listDrafts(env);

    return json({
      success: true,
      type: 'drafts',
      sourceCount: drafts.length,
      imported,
      skipped,
      d1Count: verify.length,
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

async function migratePages(context) {
  const { env } = context;
  try {
    const token = await getInstallationToken(env);
    const raw = await getFileRaw(token, PAGES_FILE);
    if (!raw) return json({ error: 'pages.json 不存在' }, 500);

    let pages;
    try {
      pages = JSON.parse(raw);
    } catch (e) {
      return json({ error: 'pages.json 格式错误' }, 500);
    }
    if (!Array.isArray(pages)) return json({ error: 'pages.json 不是数组' }, 500);

    // 构造原子 batch：先 DELETE 全部，再 INSERT 全部。
    // 单次 batch 是事务性的，中途失败会整体回滚。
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
              'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          ).bind(
            p.path,
            p.title || '',
            JSON.stringify(p.tags || []),
            p.author || '',
            p.authorId != null ? p.authorId : null,
            p.date || '',
            JSON.stringify(p.coAuthors || []),
            JSON.stringify(p.moveVotes || []),
            p.moveVoteTarget || null,
            p.allowMoveByAdmin ? 1 : 0,
            p.lastMovedAt || 0,
          ),
        );
        imported++;
      } catch (e) {
        console.error('[migrate-pages] 构造 statement 失败:', p.path, e.message);
        skipped++;
      }
    }

    // 分批提交。跨 batch 不具原子性；页面数少于 100 时无影响。
    const BATCH_SIZE = 50;
    for (let bi = 0; bi < statements.length; bi += BATCH_SIZE) {
      await env.DB.batch(statements.slice(bi, bi + BATCH_SIZE));
    }

    const verify = await listPages(env);

    return json({
      success: true,
      type: 'pages',
      sourceCount: pages.length,
      imported,
      skipped,
      d1Count: verify.length,
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

async function migrateForums(context) {
  const { env } = context;
  try {
    const token = await getInstallationToken(env);
    const raw = await getFileRaw(token, FORUM_FILE);

    if (!raw) {
      return json({ success: true, type: 'forums', imported: 0, message: 'forums.json 不存在' });
    }

    let data;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      return json({ error: 'forums.json 格式错误' }, 500);
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return json({ error: 'forums.json 结构不是对象' }, 500);
    }

    let imported = 0;
    let skipped = 0;
    const paths = Object.keys(data);

    for (let pi = 0; pi < paths.length; pi++) {
      const path = paths[pi];
      const list = data[path];
      if (!Array.isArray(list)) continue;

      for (let ci = 0; ci < list.length; ci++) {
        const c = list[ci];
        if (!c || !c.id || !c.content) {
          skipped++;
          continue;
        }

        const authorId = typeof c.authorId === 'number' ? c.authorId : 0;
        const author = c.author || 'unknown';
        const createdAt =
          typeof c.ts === 'number'
            ? c.ts
            : Date.parse((c.date || '').replace(' ', 'T')) || Date.now();
        const dateStr = c.date || '';

        try {
          await env.DB.prepare(
            'INSERT OR IGNORE INTO forum_comments (id, path, author_id, author, content, created_at, date_str) VALUES (?, ?, ?, ?, ?, ?, ?)',
          )
            .bind(c.id, path, authorId, author, c.content, createdAt, dateStr)
            .run();
          imported++;
        } catch (e) {
          skipped++;
        }
      }
    }

    // 不清空 forums.json，改为重命名备份：
    //   1. 保留原始文件，便于核对导入结果
    //   2. 重命名为 forums.migrated-{ts}.json，下次迁移时直接返回"无需迁移"
    const meta = await getFileMeta(token, FORUM_FILE);
    if (meta) {
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      const backupPath = 'forums.migrated-' + ts + '.json';

      const rawOriginal = await getFileRaw(token, FORUM_FILE);
      if (rawOriginal) {
        await putFile(
          token,
          backupPath,
          rawOriginal,
          'Backup forums.json before migration (' + imported + ' comments imported)',
        );
      }

      try {
        await deleteFile(
          token,
          FORUM_FILE,
          'Migrate: rename forums.json to ' + backupPath,
          meta.sha,
        );
      } catch (e) {
        console.warn('[migrate-forums] 删原文件失败，保留原样:', e.message);
      }
    }

    return json({
      success: true,
      type: 'forums',
      imported,
      skipped,
      message: '已导入 ' + imported + ' 条，跳过 ' + skipped + ' 条',
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

// Pages 部署兼容：只导出 onRequestPost 的路由在本站的构建形态下不会被
// 注册（实测 POST 返回 404），而导出 onRequest 的路由正常。此处补一个
// 方法感知的分发入口，避免把 GET 也错误地送进 POST 处理器。
export async function onRequest(context) {
  const method = context.request.method;
  if (method !== 'POST') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'POST', 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  return onRequestPost(context);
}
