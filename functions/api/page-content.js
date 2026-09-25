// ==============================================================
// functions/api/page-content.js
// GET  /api/page-content?path=/xxx.html   读页面源码
// POST /api/page-content  { path, content } 保存页面源码
// 仅页面作者 / 站长可操作
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, getFileMeta, putFile
} from '../_lib/github.js';
import { getPage } from '../_lib/pages.js';

const MAX_CONTENT = 1024 * 1024;   // 1 MB

function isValidPath(p) {
  return /^[a-zA-Z0-9_\-\.]+\.html?$/.test(p) && p.indexOf('..') === -1;
}

async function checkAuth(env, pagePath, user) {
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

// ---------- GET ----------
export async function onRequestGet(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const url = new URL(request.url);
  const pagePath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  if (!isValidPath(pagePath)) return json({ error: '路径不合法' }, 400);

  try {
    const auth = await checkAuth(env, pagePath, user);
    if (!auth.ok) return json({ error: auth.reason }, 403);

    const token = await getInstallationToken(env);
    const content = await getFileRaw(token, pagePath);
    if (content === null) return json({ error: '页面文件不存在' }, 404);

    return json({ path: '/' + pagePath, content: content });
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

  const pagePath = String(body.path || '').trim().replace(/^\//, '');
  const content = String(body.content == null ? '' : body.content);

  if (!isValidPath(pagePath)) return json({ error: '路径不合法' }, 400);
  if (content.length > MAX_CONTENT) {
    return json({ error: '内容过大（上限 1MB）' }, 413);
  }

  try {
    const auth = await checkAuth(env, pagePath, user);
    if (!auth.ok) return json({ error: auth.reason }, 403);

    const token = await getInstallationToken(env);
    const meta = await getFileMeta(token, pagePath);
    if (!meta) return json({ error: '页面文件不存在' }, 404);

    await putFile(
      token,
      pagePath,
      content,
      'Edit page: ' + pagePath + ' (by ' + user.username + ')',
      meta.sha
    );

    return json({ success: true, path: '/' + pagePath });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}