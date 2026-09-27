// ==============================================================
// functions/api/edit-copy.js
// POST /api/edit-copy  body: { path: "/xxx.html" }
//
//  权限：页面作者本人 或 站长
//  行为：在 drafts/ 目录下创建一份副本，并写入 drafts 表
//        → 副本会出现在沙盒站列表里
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, putFile
} from '../_lib/github.js';
import { getPage } from '../_lib/pages.js';
import {
  upsertDraft, scheduleDraftsMirror
} from '../_lib/drafts.js';
import { formatBeijingDate } from '../_lib/datetime.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const srcPath = (body.path || '').trim().replace(/^\//, '');
  if (!/^[a-zA-Z0-9_\-\.]+\.html?$/.test(srcPath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    //  检查 pages 记录 + 权限
    const record = await getPage(env, srcPath);
    if (!record) return json({ error: '该页面不在索引中' }, 404);

    if (record.authorId == null) {
      return json({ error: '此页面缺少 authorId，无法验证作者身份' }, 400);
    }

    const isAuthor = record.authorId === user.id;
    const isOwner = user.is_owner === true;

    if (!isAuthor && !isOwner) {
      return json({ error: '只有页面作者本人或站长可以编辑' }, 403);
    }

    const token = await getInstallationToken(env);

    //  读源文件
    const srcContent = await getFileRaw(token, srcPath);
    if (srcContent === null) return json({ error: '源文件不存在' }, 404);

    //  生成副本路径
    const timestamp = Date.now();
    const baseName = srcPath.replace(/\.html?$/i, '');
    const draftName = baseName + '-edit-' + timestamp + '.html';
    const draftPath = 'drafts/' + draftName;

    //  写副本文件
    await putFile(
      token,
      draftPath,
      srcContent,
      'Edit copy of ' + srcPath + ' (by ' + user.username + ')'
    );

    //  写入 drafts 表
    const entry = {
      id: 'draft-' + draftName.replace(/\.html?$/i, ''),
      path: draftPath,
      title: (record.title || baseName) + '（编辑副本）',
      tags: Array.isArray(record.tags) ? record.tags.slice() : [],
      date: formatBeijingDate(),
      status: 'revision',
      author: user.username,
      authorId: user.id
    };

    await upsertDraft(env, entry);
    scheduleDraftsMirror(token, env, context);

    return json({
      success: true,
      draftPath: draftPath,
      entry: entry
    });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}