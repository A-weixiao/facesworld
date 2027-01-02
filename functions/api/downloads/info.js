// GET /api/downloads/info?id=xxx —— 获取详情（兼容主包和扩展包）
//
// 公开访问只能看到 status = 'approved' 的记录 —— 待审资源不该对全站可见。
//
// 但审核台（admin/review/download.js）要用同一个端点看**待审**资源的详情，
// 否则审核员点开队列里的条目只会拿到 404「找不到该资源」，一条也审不了。
// 所以这里开一个仅审核员可用的分支，而不是把过滤条件整体放开。

import { getUserFromRequest } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const id = url.searchParams.get('id');
  const includePending = url.searchParams.get('includePending') === '1';

  if (!id) return json({ error: '缺少 ID' }, 400);

  try {
    // 只有管理员 / 站长能看未上架的记录。
    // 拿不到用户、或用户不是管理员时，忽略 includePending，退回公开视图 ——
    // 不报错是为了让同一个 URL 对普通用户仍然可用（查已上架的）。
    let canSeePending = false;
    if (includePending) {
      const user = await getUserFromRequest(request, env);
      canSeePending = !!(user && (user.is_admin || user.is_owner));
    }

    const record = canSeePending
      ? await env.DB.prepare('SELECT * FROM downloads WHERE id = ?').bind(id).first()
      : await env.DB.prepare("SELECT * FROM downloads WHERE id = ? AND status = 'approved'")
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
