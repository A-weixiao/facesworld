// ==============================================================
// functions/api/delete-page.js
// POST /api/delete-page   body: { path }
// 真正删除页面（HTML + pages.json 记录）
// 只有站长可以操作
// ==============================================================

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, getFileMeta, putFile, deleteFile
} from '../_lib/github.js';

const PAGES_FILE = 'pages.json';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const caller = await env.DB.prepare(
    'SELECT is_owner FROM users WHERE id = ?'
  ).bind(user.id).first();
  if (!caller || !caller.is_owner) {
    return json({ error: '只有站长可以删除页面' }, 403);
  }

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const pagePath = (body.path || '').trim().replace(/^\//, '');
  if (!pagePath || !/^[a-zA-Z0-9_\-%:\.]+\.html?$/.test(pagePath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    const pagesRaw = await getFileRaw(token, PAGES_FILE);
    if (!pagesRaw) return json({ error: 'pages.json 不存在' }, 500);
    let pages;
    try { pages = JSON.parse(pagesRaw); }
    catch (e) { return json({ error: '格式错误' }, 500); }

    var idx = -1;
    for (var i = 0; i < pages.length; i++) {
      if (String(pages[i].path || '').replace(/^\//, '') === pagePath) {
        idx = i; break;
      }
    }
    if (idx === -1) return json({ error: '找不到该页面记录' }, 404);

    const fileMeta = await getFileMeta(token, pagePath);
    if (fileMeta) {
      await deleteFile(
        token,
        pagePath,
        'Delete: ' + pagePath + ' (by ' + user.username + ')',
        fileMeta.sha
      );
    }

    pages.splice(idx, 1);
    const pagesMeta = await getFileMeta(token, PAGES_FILE);
    await putFile(
      token,
      PAGES_FILE,
      formatJsonArray(pages),
      'Delete entry: ' + pagePath,
      pagesMeta ? pagesMeta.sha : null
    );

    return json({ success: true, deleted: pagePath });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}