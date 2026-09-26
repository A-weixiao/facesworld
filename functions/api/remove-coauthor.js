// ==============================================================
// functions/api/remove-coauthor.js
// POST /api/remove-coauthor  body: { path, name, userId? }
// 只有页面原作者可以调用
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken } from '../_lib/github.js';
import { getPage, upsertPage, scheduleMirror } from '../_lib/pages.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const pagePath   = (body.path || '').trim().replace(/^\//, '');
  const targetName = (body.name || '').trim();
  const targetId   = body.userId;

  if (!pagePath || !targetName) {
    return json({ error: '参数不完整' }, 400);
  }
  if (!/^[a-zA-Z0-9_\-\.]+\.html?$/.test(pagePath) || pagePath.indexOf('..') !== -1) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    const record = await getPage(env, pagePath);
    if (!record) return json({ error: '找不到该页面' }, 404);

    if (record.authorId == null) {
      return json({ error: '此页面缺少 authorId，无法验证作者身份' }, 400);
    }
    if (record.authorId !== user.id) {
      return json({ error: '只有原作者可以移除共同创作者' }, 403);
    }

    //  不能移除原作者
    //    优先用 id 判断（改名后 record.author 快照会过时）
    //    无 targetId 时退回用名字快照
    if (targetId != null && record.authorId === targetId) {
      return json({ error: '不能移除原作者' }, 400);
    }
    if (targetId == null && record.author === targetName) {
      return json({ error: '不能移除原作者' }, 400);
    }

    if (!Array.isArray(record.coAuthors)) record.coAuthors = [];
    var before = record.coAuthors.length;

    record.coAuthors = record.coAuthors.filter(function (ca) {
      if (!ca) return false;
      if (typeof ca === 'string') return ca !== targetName;
      if (!ca.name || ca.name !== targetName) return true;
      if (targetId != null && ca.id != null && ca.id !== targetId) return true;
      return false;
    });

    var removed = record.coAuthors.length < before;
    if (!removed) {
      return json({ error: '该用户不是共同创作者' }, 404);
    }

    await upsertPage(env, record);
    scheduleMirror(token, env, context);

    return json({ success: true, coAuthors: record.coAuthors });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}