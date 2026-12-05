// GET /api/meta/logs?source=xxx&limit=100
// 权限：仅站长
// 用途：查询服务端错误日志，并返回最近 24 小时按来源统计的分布

import { json, requireOwner } from '../../_lib/auth.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const r = await requireOwner(request, env);
  if (r.error) return r.error;

  const url = new URL(request.url);
  const sourceFilter = (url.searchParams.get('source') || '').trim();
  const limit = Math.min(Number(url.searchParams.get('limit')) || 100, 500);

  try {
    let sql = 'SELECT * FROM error_logs WHERE 1 = 1';
    const bind = [];
    if (sourceFilter) {
      sql += ' AND source = ?';
      bind.push(sourceFilter);
    }
    sql += ' ORDER BY created_at DESC LIMIT ?';
    bind.push(limit);

    const rows = await env.DB.prepare(sql)
      .bind(...bind)
      .all();

    const logs = (rows.results || []).map(function (row) {
      let context = null;
      if (row.context) {
        try {
          context = JSON.parse(row.context);
        } catch (e) {
          context = { _text: row.context };
        }
      }
      return {
        id: row.id,
        source: row.source,
        message: row.message,
        stack: row.stack,
        context: context,
        createdAt: row.created_at,
      };
    });

    // 最近 24 小时各来源的错误条数
    const stats = await env.DB.prepare(
      'SELECT source, COUNT(*) AS c FROM error_logs ' +
        'WHERE created_at > ? GROUP BY source ORDER BY c DESC LIMIT 20',
    )
      .bind(Date.now() - 24 * 60 * 60 * 1000)
      .all();

    return json({
      logs: logs,
      stats: (stats.results || []).map(function (r) {
        return { source: r.source, count: r.c };
      }),
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
