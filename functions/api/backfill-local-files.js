// POST /api/backfill-local-files
// 站长专用：从 file_reviews 表回填 local_files（历史图片没有上传者记录时用）
// 只回填 status='approved' 的记录，已存在的跳过

import { json, requireOwner } from '../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireOwner(request, env);
  if (r.error) return r.error;

  try {
    const rows = await env.DB.prepare(
      'SELECT final_name, uploader_id, uploader_name, decided_at, decided_by ' +
      "FROM file_reviews WHERE status = 'approved' AND final_name IS NOT NULL"
    ).all();

    let inserted = 0;
    let skipped = 0;

    for (const row of (rows.results || [])) {
      try {
        const result = await env.DB.prepare(
          'INSERT OR IGNORE INTO local_files ' +
          '(name, uploader_id, uploader_name, approved_at, approved_by) ' +
          'VALUES (?, ?, ?, ?, ?)'
        ).bind(
          row.final_name,
          row.uploader_id,
          row.uploader_name,
          row.decided_at || Date.now(),
          row.decided_by || null
        ).run();

        if (result.meta && result.meta.changes > 0) inserted++;
        else skipped++;
      } catch (e) {
        skipped++;
      }
    }

    return json({
      success: true,
      total: rows.results ? rows.results.length : 0,
      inserted: inserted,
      skipped: skipped
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}