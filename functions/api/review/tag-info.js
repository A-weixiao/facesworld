// GET /api/review/tag-info?id=tr-xxx
// 权限：标签申请者本人 / 管理员 / 站长
// 用途：查询单条标签审核的详情

import { requireLogin } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const url = new URL(request.url);
  const id = (url.searchParams.get('id') || '').trim();
  if (!/^tr-[a-zA-Z0-9\-]+$/.test(id)) {
    return json({ error: 'ID 不合法' }, 400);
  }

  try {
    const row = await env.DB.prepare('SELECT * FROM tag_reviews WHERE id = ?').bind(id).first();

    if (!row) return json({ error: '审核记录不存在' }, 404);

    const isModerator = user.is_owner || user.is_admin;
    const isAuthor = row.author_id === user.id;
    if (!isModerator && !isAuthor) {
      return json({ forbidden: true });
    }

    return json({
      id: row.id,
      pagePath: row.page_path,
      tag: row.tag,
      author: row.author_name,
      authorId: row.author_id,
      status: row.status,
      createdAt: row.created_at,
      decidedAt: row.decided_at,
      rejectReason: row.reject_reason,
      canDecide: isModerator && row.status === 'pending',
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
