// ==============================================================
// functions/api/migrate-forums.js
// POST /api/migrate-forums
// Header: Authorization: Bearer <CLEANUP_TOKEN>
//
// 一次性把 forums.json 导入 D1 forum_comments，导入后清空 forums.json
// ==============================================================

import { json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, getFileMeta, putFile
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

    var imported = 0;
    var skipped = 0;
    var paths = Object.keys(data);

    for (var pi = 0; pi < paths.length; pi++) {
      var path = paths[pi];
      var list = data[path];
      if (!Array.isArray(list)) continue;

      for (var ci = 0; ci < list.length; ci++) {
        var c = list[ci];
        if (!c || !c.id || !c.content) { skipped++; continue; }

        // 老评论可能没有 authorId 或 ts
        var authorId = (typeof c.authorId === 'number') ? c.authorId : 0;
        var author = c.author || 'unknown';
        var createdAt = (typeof c.ts === 'number')
          ? c.ts
          : (Date.parse((c.date || '').replace(' ', 'T')) || Date.now());
        var dateStr = c.date || '';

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

    // 清空 forums.json
    var meta = await getFileMeta(token, FORUM_FILE);
    if (meta) {
      await putFile(
        token,
        FORUM_FILE,
        '{}\n',
        'Migrate forums.json to D1 (imported ' + imported + ' comments)',
        meta.sha
      );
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