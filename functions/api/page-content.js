// ==============================================================
// functions/api/page-content.js
// GET  /api/page-content?path=/xxx.html 或 drafts/xxx.html
// POST /api/page-content  { path, content }
// 仅作者 / 站长可操作
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, getFileMeta, putFile
} from '../_lib/github.js';
import { getPage } from '../_lib/pages.js';

const DRAFTS_FILE = 'drafts.json';
const MAX_CONTENT = 1024 * 1024;

function isValidPath(p) {
  return /^(drafts\/)?[a-zA-Z0-9_\-\.]+\.html?$/.test(p) && p.indexOf('..') === -1;
}

async function checkAuth(env, token, pagePath, user) {
  // 草稿
  if (pagePath.indexOf('drafts/') === 0) {
    const raw = await getFileRaw(token, DRAFTS_FILE);
    if (!raw) return { ok: false, reason: '草稿索引不存在' };
    let drafts;
    try { drafts = JSON.parse(raw); }
    catch (e) { return { ok: false, reason: 'drafts.json 格式错误' }; }
    if (!Array.isArray(drafts)) return { ok: false, reason: 'drafts.json 格式错误' };

    const rec = drafts.find(function (d) { return d && d.path === pagePath; });
    if (!rec) return { ok: false, reason: '草稿不在索引中' };
    if (rec.authorId == null) return { ok: false, reason: '此草稿缺少 authorId' };

    const isAuthor = rec.authorId === user.id;
    const isOwner = user.is_owner === true;
    if (!isAuthor && !isOwner) {
      return { ok: false, reason: '只有草稿作者或站长可以编辑' };
    }
    return { ok: true, record: rec };
  }

  // 正式页面
  const record = await getPage(env, pagePath);
  if (!record) return { ok: false, reason: '页面不在索引中' };
  if (record.authorId == null) {
    return { ok: false, reason: '此页面缺少 authorId' };
  }
  const isAuthor = record.authorId === user.id;
  const isOwner = user.is_owner === true;
  if (!isAuthor && !isOwner) {
    return { ok: false, reason: '只有页面作者或站长可以编辑' };
  }
  return { ok: true, record };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const url = new URL(request.url);
  const pagePath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  if (!isValidPath(pagePath)) return json({ error: '路径不合法' }, 400);

  try {
    const token = await getInstallationToken(env);
    const auth = await checkAuth(env, token, pagePath, user);
    if (!auth.ok) return json({ error: auth.reason }, 403);

    const content = await getFileRaw(token, pagePath);
    if (content === null) return json({ error: '文件不存在' }, 404);

    return json({ path: '/' + pagePath, content: content });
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

  const pagePath = String(body.path || '').trim().replace(/^\//, '');
  const content = String(body.content == null ? '' : body.content);

  if (!isValidPath(pagePath)) return json({ error: '路径不合法' }, 400);
  if (content.length > MAX_CONTENT) {
    return json({ error: '内容过大（上限 1MB）' }, 413);
  }

  try {
    const token = await getInstallationToken(env);
    const auth = await checkAuth(env, token, pagePath, user);
    if (!auth.ok) return json({ error: auth.reason }, 403);

    const meta = await getFileMeta(token, pagePath);
    if (!meta) return json({ error: '文件不存在' }, 404);

    await putFile(
      token,
      pagePath,
      content,
      'Edit ' + pagePath + ' (by ' + user.username + ')',
      meta.sha
    );

    return json({ success: true, path: '/' + pagePath });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}