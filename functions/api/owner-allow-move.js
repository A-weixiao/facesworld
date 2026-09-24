// ==============================================================
// functions/api/owner-allow-move.js
// POST /api/owner-allow-move   body: { path }
// 站长对自己页面授权 allowMoveByAdmin = true
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken } from '../_lib/github.js';
import { getPage, upsertPage, scheduleMirror } from '../_lib/pages.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const caller = await env.DB.prepare(
    'SELECT is_owner FROM users WHERE id = ?'
  ).bind(user.id).first();
  if (!caller || !caller.is_owner) {
    return json({ error: '只有站长可以操作' }, 403);
  }

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const pagePath = (body.path || '').trim().replace(/^\//, '');
  if (!pagePath || !/^[a-zA-Z0-9_\-\.]+\.html?$/.test(pagePath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    const record = await getPage(env, pagePath);
    if (!record) return json({ error: '找不到该页面' }, 404);

    if (record.authorId == null) {
      return json({ error: '此页面缺少 authorId，无法验证作者身份' }, 400);
    }
    if (record.authorId !== user.id) {
      return json({ error: '只能授权自己创建的页面' }, 403);
    }

    record.allowMoveByAdmin = true;
    record.moveVotes = [];
    record.moveVoteTarget = null;

    await upsertPage(env, record);
    scheduleMirror(token, env, context);

    return json({ success: true });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}