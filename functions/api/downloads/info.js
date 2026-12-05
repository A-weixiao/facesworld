// GET /api/downloads/info?id=xxx —— 获取详情（兼容主包和扩展包）

import { json } from '../../_lib/auth.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const id = url.searchParams.get('id');

  if (!id) return json({ error: '缺少 ID' }, 400);

  try {
    // 1. 查询资源本体
    const record = await env.DB.prepare(
      "SELECT * FROM downloads WHERE id = ? AND status = 'approved'",
    )
      .bind(id)
      .first();

    if (!record) return json({ error: '找不到该资源' }, 404);

    // 解析 JSON 字段
    record.dependencies = JSON.parse(record.dependencies_json || '[]');
    record.assets = JSON.parse(record.assets_json || '[]');

    // 2. 如果是主包，查询其关联的独立扩展包（如果允许）
    if (!record.parent_id) {
      const extRes = await env.DB.prepare(
        "SELECT id, name, author_id, is_official, created_at FROM downloads WHERE parent_id = ? AND status = 'approved'",
      )
        .bind(id)
        .all();
      record.extensions = extRes.results || [];
    }

    return json({ record });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
