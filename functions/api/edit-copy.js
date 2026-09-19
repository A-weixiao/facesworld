// ==============================================================
// functions/api/edit-copy.js
// POST /api/edit-copy  body: { path: "/xxx.html" }
// 只有页面作者本人可以调用
// 在 drafts/ 目录下创建副本，副本不写入 drafts.json，
// 因此不会出现在沙盒站列表中。
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, putFile
} from '../_lib/github.js';

const PAGES_FILE = 'pages.json';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  let srcPath = (body.path || '').trim().replace(/^\//, '');
  if (!/^[a-zA-Z0-9_\-%:\.]+\.html?$/.test(srcPath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    // 检查 pages.json 里这条记录的作者
    const pagesRaw = await getFileRaw(token, PAGES_FILE);
    if (!pagesRaw) return json({ error: 'pages.json 不存在' }, 500);
    let pages;
    try { pages = JSON.parse(pagesRaw); }
    catch (e) { return json({ error: 'pages.json 格式错误' }, 500); }
    if (!Array.isArray(pages)) return json({ error: 'pages.json 格式错误' }, 500);

    var record = null;
    for (var i = 0; i < pages.length; i++) {
      var p = String(pages[i].path || '').replace(/^\//, '');
      if (p === srcPath) { record = pages[i]; break; }
    }
    if (!record) return json({ error: '该页面不在索引中' }, 404);

    if (record.authorId == null) {
      return json({ error: '此页面缺少 authorId，无法验证作者身份' }, 400);
    }

    var isAuthor = record.authorId != null && record.authorId === user.id;

    // 站长可以编辑任何页面
    var isOwner = false;
    if (!isAuthor) {
      var ownerRow = await env.DB.prepare(
        'SELECT is_owner FROM users WHERE id = ?'
      ).bind(user.id).first();
      isOwner = !!(ownerRow && ownerRow.is_owner);
    }

    if (!isAuthor && !isOwner) {
      return json({ error: '只有页面作者本人可编辑' }, 403);
    }

    // 读源文件
    const srcContent = await getFileRaw(token, srcPath);
    if (srcContent === null) return json({ error: '源文件不存在' }, 404);

    // 生成副本路径（不写入 drafts.json，所以沙盒站看不到）
    const timestamp = Date.now();
    const baseName = srcPath.replace(/\.html?$/i, '');
    const draftName = baseName + '-edit-' + timestamp + '.html';
    const draftPath = 'drafts/' + draftName;

    await putFile(
      token,
      draftPath,
      srcContent,
      'Edit copy of ' + srcPath + ' (by ' + user.username + ')'
    );

    return json({ success: true, draftPath: draftPath });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}