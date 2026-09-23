// ==============================================================
// functions/api/update-preferences.js
// POST /api/update-preferences   body: { tabSize }
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';

const VALID_TAB_SIZES = [1, 2, 3, 4, 5, 6, 8, 10, 12];

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const tabSize = Number(body.tabSize);
  if (VALID_TAB_SIZES.indexOf(tabSize) === -1) {
    return json({ error: '无效的缩进值' }, 400);
  }

  try {
    await env.DB.prepare(
      'UPDATE users SET tab_size = ? WHERE id = ?'
    ).bind(tabSize, user.id).run();

    return json({ success: true, tabSize: tabSize });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}