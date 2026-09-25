// ==============================================================
// functions/api/draft-content.js
// GET  /api/draft-content?path=drafts/xxx.html   读草稿原文
// POST /api/draft-content  { path, content }     保存草稿
// 仅草稿作者本人 / 站长可操作
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, getFileMeta, putFile
} from '../_lib/github.js';

const DRAFTS_FILE = 'drafts.json';
const MAX_CONTENT = 500 * 1024;   // 500 KB

function isValidDraftPath(p) {
  return /^drafts\/[a-z0-9-]+\.html?$/i.test(p);
}

// 检查当前用户是否有权编辑这个草稿
async function checkDraftAuth(env, token, draftPath, user) {
  const raw = await getFileRaw(token, DRAFTS_FILE);
  if (!raw) return { ok: false, reason: '草稿索引不存在' };

  let drafts;
  try { drafts = JSON.parse(raw); }
  catch (e) { return { ok: false, reason: '草稿索引格式错误' }; }
  if (!Array.isArray(drafts)) return { ok: false, reason: '草稿索引格式错误' };

  const rec = drafts.find(function (d) { return d && d.path === draftPath; });

  // 不在索引里的（edit-copy 创建的副本）——按文件作者判断
  if (!rec) {
    // edit-copy 的副本没进 drafts.json，允许站长编辑
    if (user.is_owner) return { ok: true, record: null };
    // 从文件名推断：xxx-edit-{timestamp}.html 无法反推作者
    return { ok: false, reason: '该草稿未在索引中，仅站长可编辑' };
  }

  if (rec.authorId == null) {
    return { ok: false, reason: '此草稿缺少 authorId' };
  }
  if (rec.authorId !== user.id && !user.is_owner) {
    return { ok: false, reason: '只能编辑自己的草稿' };
  }
  return { ok: true, record: rec };
}

// ---------- GET ----------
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
    const token = await getInstallationToken(env);

    const auth = await checkDraftAuth(env, token, draftPath, user);
    if (!auth.ok) return json({ error: auth.reason }, 403);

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

// ---------- POST ----------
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
    const token = await getInstallationToken(env);

    const auth = await checkDraftAuth(env, token, draftPath, user);
    if (!auth.ok) return json({ error: auth.reason }, 403);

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