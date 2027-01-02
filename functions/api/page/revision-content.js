// GET /api/page/revision-content?path=xxx.html&sha=abc123
// 权限：页面作者本人 / 管理员 / 站长
// 用途：读取指定 commit 下的页面内容，供历史面板预览

import { requireLogin } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { getInstallationToken, getFileAtRef } from '../../_lib/github.js';
import { getPage } from '../../_lib/pages.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const url = new URL(request.url);
  const pagePath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  const sha = (url.searchParams.get('sha') || '').trim();

  if (!/^(?:sandbox\/)?[a-z0-9_\-]+\.html?$/i.test(pagePath)) {
    return json({ error: '路径不合法' }, 400);
  }
  if (!/^[a-f0-9]{7,40}$/i.test(sha)) {
    return json({ error: 'sha 不合法' }, 400);
  }

  try {
    const record = await getPage(env, pagePath);
    if (!record) return json({ error: '页面不存在' }, 404);

    const isAuthor = record.authorId === user.id;
    const isModerator = user.is_owner || user.is_admin;
    if (!isAuthor && !isModerator) {
      return json({ error: '只有作者或管理员可以查看历史' }, 403);
    }

    const token = await getInstallationToken(env);
    const content = await getFileAtRef(token, pagePath, sha);
    if (content === null) {
      return json({ error: '该版本不存在' }, 404);
    }

    return json({
      path: pagePath,
      sha: sha,
      content: content,
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
