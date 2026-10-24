// GET  /api/theme-content?path=drafts/xxx.css   读取板式 CSS 源码
// POST /api/theme-content  { path, content }     保存板式 CSS 源码
// 权限：GET 需登录；POST 需登录，且仅板式作者或站长可写
//
// 板式 CSS 与预览页一一对应。预览页草稿路径为 xxx.css.html，
// 本接口据以定位作者信息。

import { json, requireLogin, readJsonBody } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, getFileMeta, putFile
} from '../_lib/github.js';
import { getDraft } from '../_lib/drafts.js';

const MAX_CONTENT = 200 * 1024;

function isValidThemeCssPath(p) {
  return /^drafts\/[a-z0-9-]+\.css$/.test(p);
}

// 定位 CSS 对应的预览页草稿记录。作者与权限信息均以该记录为准。
async function getPreviewDraft(env, cssPath) {
  return await getDraft(env, cssPath + '.html');
}

export async function onRequestGet(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const url = new URL(request.url);
  const cssPath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  if (!isValidThemeCssPath(cssPath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const draft = await getPreviewDraft(env, cssPath);
    if (!draft) return json({ error: '找不到对应板式' }, 404);

    const token = await getInstallationToken(env);
    const content = await getFileRaw(token, cssPath);
    if (content === null) return json({ error: '板式文件不存在' }, 404);

    const isAuthor = draft.authorId === user.id;
    const canEdit = isAuthor || user.is_owner === true;

    return json({
      path: cssPath,
      content: content,
      title: draft.title || cssPath,
      authorId: draft.authorId,
      isAuthor: isAuthor,
      canEdit: canEdit
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const cssPath = String(body.path || '').trim().replace(/^\//, '');
  const content = String(body.content == null ? '' : body.content);

  if (!isValidThemeCssPath(cssPath)) {
    return json({ error: '路径不合法' }, 400);
  }
  if (content.length > MAX_CONTENT) {
    return json({ error: '内容过大（上限 200 KB）' }, 413);
  }

  try {
    const draft = await getPreviewDraft(env, cssPath);
    if (!draft) return json({ error: '找不到对应板式' }, 404);

    if (draft.authorId == null) {
      return json({ error: '缺少 authorId' }, 400);
    }
    if (draft.authorId !== user.id && !user.is_owner) {
      return json({ error: '只有作者或站长可以编辑' }, 403);
    }

    const token = await getInstallationToken(env);
    const meta = await getFileMeta(token, cssPath);
    if (!meta) return json({ error: '文件不存在' }, 404);

    await putFile(
      token,
      cssPath,
      content,
      'Edit theme: ' + cssPath + ' (by ' + user.username + ')',
      meta.sha
    );

    return json({ success: true, path: cssPath });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}