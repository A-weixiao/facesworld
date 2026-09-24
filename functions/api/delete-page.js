// ==============================================================
// functions/api/delete-page.js
// POST /api/delete-page   body: { path }
// 真正删除页面（HTML + pages.json 记录）
// 只有站长可以操作
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileMeta, deleteFile
} from '../_lib/github.js';
import { getPage, deletePage, scheduleMirror } from '../_lib/pages.js';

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
  if (!pagePath || !/^[a-zA-Z0-9_\-\.]+\.html?$/.test(pagePath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    // 检查记录是否存在
    const record = await getPage(env, pagePath);
    if (!record) return json({ error: '找不到该页面记录' }, 404);

    // 删 HTML 文件
    const fileMeta = await getFileMeta(token, pagePath);
    if (fileMeta) {
      await deleteFile(
        token,
        pagePath,
        'Delete: ' + pagePath + ' (by ' + user.username + ')',
        fileMeta.sha
      );
    }

    // 删 D1 记录
    await deletePage(env, pagePath);

    // 异步镜像回 pages.json
    scheduleMirror(token, env, context);

    return json({ success: true, deleted: pagePath });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}