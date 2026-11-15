// POST /api/backfill-local-files
// 权限：仅站长
// 用途：从 file_reviews 表回填 local_files 表。
//       用于历史图片缺少上传者记录的情形。
//
// 仅回填 status = 'approved' 的记录。已存在的记录跳过。

import { json, requireOwner } from '../_lib/auth.js';

export async function onRequestPost(context) {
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
