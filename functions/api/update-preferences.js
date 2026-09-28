// POST /api/update-preferences  { tabSize }

import { json, requireLogin, readJsonBody } from '../_lib/auth.js';

const VALID_TAB_SIZES = [1, 2, 3, 4, 5, 6, 8, 10, 12];

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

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