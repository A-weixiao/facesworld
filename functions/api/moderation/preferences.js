// GET  /api/moderation/preferences
// POST /api/moderation/preferences  { prefs: { draft: true, image: true... } }
import { requireLogin } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const r = await requireLogin(request, env);
  if (r.error) return r.error;

  try {
    const row = await env.DB.prepare('SELECT review_prefs FROM users WHERE id = ?')
      .bind(r.user.id)
      .first();
    const prefs =
      row && row.review_prefs
        ? JSON.parse(row.review_prefs)
        : { draft: true, image: true, tag: true, download: true };
    return json({ prefs });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const r = await requireLogin(request, env);
  if (r.error) return r.error;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const prefs = b.body.prefs || {};

  // 校验：至少保留一项为 true
  const hasTrue =
    prefs.draft === true || prefs.image === true || prefs.tag === true || prefs.download === true;
  if (!hasTrue) {
    return json({ error: '至少需要保留一项审核通知' }, 400);
  }

  try {
    const prefsStr = JSON.stringify({
      draft: !!prefs.draft,
      image: !!prefs.image,
      tag: !!prefs.tag,
      download: !!prefs.download,
    });
    await env.DB.prepare('UPDATE users SET review_prefs = ? WHERE id = ?')
      .bind(prefsStr, r.user.id)
      .run();
    return json({ success: true, prefs: JSON.parse(prefsStr) });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
