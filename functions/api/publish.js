// POST /api/publish  { path: "drafts/xxx" }
// 权限：草稿作者本人 / 站长
// 用途：作者直接发布草稿（旧接口）。新流程请使用 /api/submit-review。

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken } from '../_lib/github.js';
import { getDraft } from '../_lib/drafts.js';
import { publishDraft } from '../_lib/publish-draft.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: '请求格式错误' }, 400);
  }

  const draftPath = (body.path || '').trim();
  if (!draftPath || !/^drafts\/[a-z0-9-]+\.html$/.test(draftPath)) {
    return json({ error: '草稿路径不合法' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    const record = await getDraft(env, draftPath);
    if (!record) return json({ error: '找不到该草稿' }, 404);
    if (record.authorId == null) return json({ error: '草稿缺少 authorId' }, 400);
    if (record.authorId !== user.id && !user.is_owner) {
      return json({ error: '只能发布自己的草稿' }, 403);
    }

    const result = await publishDraft(env, token, draftPath, user, context);
    return json(result);
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}
