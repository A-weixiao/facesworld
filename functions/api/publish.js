// ==============================================================
// functions/api/submit-review.js
// POST /api/submit-review   body: { path: "drafts/xxx.html" }
// 作者直接发布（旧接口，保留）
// 新流程请用 /api/submit-review
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getFileRaw } from '../_lib/github.js';
import { getInstallationToken } from '../_lib/github.js';
import { publishDraft } from '../_lib/publish-draft.js';

const DRAFTS_FILE = 'drafts.json';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const draftPath = (body.path || '').trim();
  if (!draftPath || !/^drafts\/[a-z0-9-]+\.html$/.test(draftPath)) {
    return json({ error: '草稿路径不合法' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    // 校验作者
    const draftsRaw = await getFileRaw(token, DRAFTS_FILE);
    if (!draftsRaw) return json({ error: 'drafts.json 不存在' }, 500);

    let drafts;
    try { drafts = JSON.parse(draftsRaw); }
    catch (e) { return json({ error: 'drafts.json 格式错误' }, 500); }
    if (!Array.isArray(drafts)) return json({ error: 'drafts.json 格式错误' }, 500);

    const record = drafts.find(function (d) { return d.path === draftPath; });
    if (!record) return json({ error: '找不到该草稿' }, 404);
    if (record.authorId == null) return json({ error: '草稿缺少 authorId' }, 400);
    if (record.authorId !== user.id && !user.is_owner) {
      return json({ error: '只能发布自己的草稿' }, 403);
    }

    const result = await publishDraft(env, token, draftPath, user, context);
    return json(result);
  } catch (err) {
    return json({ error: err.message || String(err) }, 500);
  }
}