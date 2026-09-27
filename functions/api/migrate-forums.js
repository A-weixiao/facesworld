// POST /api/migrate-forums
// Header: Authorization: Bearer <CLEANUP_TOKEN>
// 一次性把 forums.json 导入 D1 forum_comments，之后把 forums.json 改名备份

import { json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, getFileMeta, putFile, deleteFile
} from '../_lib/github.js';

const FORUM_FILE = 'forums.json';

export async function onRequestPost(context) {
  const { request, env } = context;

  const authHeader = request.headers.get('Authorization') || '';
  const expected = 'Bearer ' + (env.CLEANUP_TOKEN || '');
  if (!env.CLEANUP_TOKEN || authHeader !== expected) {
    return json({ error: '未授权' }, 401);
  }

  try {
    const token = await getInstallationToken(env);
    const raw = await getFileRaw(token, FORUM_FILE);

    if (!raw) return json({ success: true, imported: 0, message: 'forums.json 不存在' });

    let data;
    try { data = JSON.parse(raw); }
    catch (e) { return json({ error: 'forums.json 格式错误' }, 500); }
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
        if (!c || !c.id || !c.content) { skipped++; continue; }

        // 老评论可能没有 authorId 或 ts
        const authorId = (typeof c.authorId === 'number') ? c.authorId : 0;
        const author = c.author || 'unknown';
        const createdAt = (typeof c.ts === 'number')
          ? c.ts
          : (Date.parse((c.date || '').replace(' ', 'T')) || Date.now());
        const dateStr = c.date || '';

        try {
          await env.DB.prepare(
            'INSERT OR IGNORE INTO forum_comments (id, path, author_id, author, content, created_at, date_str) VALUES (?, ?, ?, ?, ?, ?, ?)'
          ).bind(c.id, path, authorId, author, c.content, createdAt, dateStr).run();
          imported++;
        } catch (e) {
          skipped++;
        }
      }
    }

    // 不清空 forums.json —— 改名备份
    // 1. 保留原始文件，万一导入有问题可以核对
    // 2. 改成 forums.migrated-{ts}.json，下次跑 migrate-forums 直接返回"无需迁移"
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
          'Backup forums.json before migration (' + imported + ' comments imported)'
        );
      }

      try {
        await deleteFile(
          token,
          FORUM_FILE,
          'Migrate: rename forums.json to ' + backupPath,
          meta.sha
        );
      } catch (e) {
        console.warn('[migrate-forums] 删原文件失败，保留原样:', e.message);
      }
    }

    return json({
      success: true,
      imported: imported,
      skipped: skipped,
      message: '已导入 ' + imported + ' 条，跳过 ' + skipped + ' 条'
    });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}