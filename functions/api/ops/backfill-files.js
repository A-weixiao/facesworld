// POST /api/ops/backfill-files
// 权限：仅站长
// 用途：从 file_reviews 表回填 local_files 表。
//       用于历史图片缺少上传者记录的情形。
//
// 仅回填 status = 'approved' 的记录。已存在的记录跳过。

import { requireOwner } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequest(context) {
  const { request, env } = context;

  const r = await requireOwner(request, env);
  if (r.error) return r.error;

  try {
    const rows = await env.DB.prepare(
      'SELECT final_name, uploader_id, uploader_name, decided_at, decided_by ' +
        "FROM file_reviews WHERE status = 'approved' AND final_name IS NOT NULL",
    ).all();

    let inserted = 0;
    let skipped = 0;

    for (const row of rows.results || []) {
      try {
        const result = await env.DB.prepare(
          'INSERT OR IGNORE INTO local_files ' +
            '(name, uploader_id, uploader_name, approved_at, approved_by) ' +
            'VALUES (?, ?, ?, ?, ?)',
        )
          .bind(
            row.final_name,
            row.uploader_id,
            row.uploader_name,
            row.decided_at || Date.now(),
            row.decided_by || null,
          )
          .run();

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
      skipped: skipped,
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
