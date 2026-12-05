// GET /api/downloads/search?q=关键词
// 返回匹配的下载资源，用于依赖项关联
import { json } from '../../_lib/auth.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const q = url.searchParams.get('q') || '';

  try {
    const rows = await env.DB.prepare(
      "SELECT id, name, version FROM downloads WHERE name LIKE ? AND parent_id IS NULL AND status = 'approved' LIMIT 10",
    )
      .bind('%' + q + '%')
      .all();

    return json({ results: rows.results || [] });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
