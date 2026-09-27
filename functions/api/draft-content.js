// ==============================================================
// functions/api/draft-content.js
// GET  /api/draft-content?path=drafts/xxx.html   读草稿原文
// POST /api/draft-content  { path, content }     保存草稿
// 仅草稿作者本人 / 站长可操作
//
//  数据源：D1（drafts 表）—— 草稿 HTML 文件仍在 GitHub
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, getFileMeta, putFile
} from '../_lib/github.js';
import { getDraft } from '../_lib/drafts.js';

const MAX_CONTENT = 500 * 1024;

function isValidDraftPath(p) {
  return /^drafts\/[a-z0-9-]+\.html?$/i.test(p);
}

async function checkDraftAuth(env, draftPath, user) {
  const rec = await getDraft(env, draftPath);

  if (!rec) {
    if (user.is_owner) return { ok: true, record: null };
    return { ok: false, reason: '该草稿不在索引中，仅站长可编辑' };
  }

  if (rec.authorId == null) {
    return { ok: false, reason: '此草稿缺少 authorId' };
  }
  if (rec.authorId !== user.id && !user.is_owner) {
    return { ok: false, reason: '只能编辑自己的草稿' };
  }
  return { ok: true, record: rec };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const url = new URL(request.url);
  const draftPath = (url.searchParams.get('path') || '').trim();
  if (!isValidDraftPath(draftPath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const auth = await checkDraftAuth(env, draftPath, user);
    if (!auth.ok) return json({ error: auth.reason }, 403);

    const token = await getInstallationToken(env);
    const content = await getFileRaw(token, draftPath);
    if (content === null) return json({ error: '草稿文件不存在' }, 404);

    return json({
      path: draftPath,
      content: content,
      title: (auth.record && auth.record.title) || null
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const draftPath = String(body.path || '').trim();
  const content = String(body.content == null ? '' : body.content);

  if (!isValidDraftPath(draftPath)) {
    return json({ error: '路径不合法' }, 400);
  }
  if (content.length > MAX_CONTENT) {
    return json({ error: '内容过大（上限 500 KB）' }, 413);
  }

  try {
    const auth = await checkDraftAuth(env, draftPath, user);
    if (!auth.ok) return json({ error: auth.reason }, 403);

    const token = await getInstallationToken(env);
    const meta = await getFileMeta(token, draftPath);
    if (!meta) return json({ error: '草稿文件不存在' }, 404);

    await putFile(
      token,
      draftPath,
      content,
      'Edit draft: ' + draftPath + ' (by ' + user.username + ')',
      meta.sha
    );

    return json({ success: true, path: draftPath });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}