// ==============================================================
// functions/api/remove-coauthor.js
// POST /api/remove-coauthor  body: { path, name, userId? }
// 只有页面原作者可以调用
// ==============================================================

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, safeUpdate
} from '../_lib/github.js';

const PAGES_FILE = 'pages.json';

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
  if (!/^[a-zA-Z0-9_\-\.]+\.html?$/.test(pagePath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    const raw = await getFileRaw(token, PAGES_FILE);
    if (!raw) return json({ error: 'pages.json 不存在' }, 500);

    let pages;
    try { pages = JSON.parse(raw); }
    catch (e) { return json({ error: 'pages.json 格式错误' }, 500); }
    if (!Array.isArray(pages)) return json({ error: 'pages.json 格式错误' }, 500);

    var record = null;
    for (var i = 0; i < pages.length; i++) {
      if (String(pages[i].path || '').replace(/^\//, '') === pagePath) {
        record = pages[i]; break;
      }
    }
    if (!record) return json({ error: '找不到该页面' }, 404);

    if (record.authorId == null) {
      return json({ error: '此页面缺少 authorId，无法验证作者身份' }, 400);
    }
    if (record.authorId !== user.id) {
      return json({ error: '只有原作者可以移除共同创作者' }, 403);
    }
    if (record.author === targetName) {
      return json({ error: '不能移除原作者' }, 400);
    }

    var removed = false;
    var finalCoAuthors = null;

    await safeUpdate(
      token,
      PAGES_FILE,
      function (pagesList) {
        var rec = null;
        for (var k = 0; k < pagesList.length; k++) {
          if (String(pagesList[k].path || '').replace(/^\//, '') === pagePath) {
            rec = pagesList[k]; break;
          }
        }
        if (!rec) throw new Error('页面记录消失');
        if (!Array.isArray(rec.coAuthors)) rec.coAuthors = [];

        var before = rec.coAuthors.length;
        rec.coAuthors = rec.coAuthors.filter(function (ca) {
          if (!ca) return false;
          if (typeof ca === 'string') return ca !== targetName;
          if (!ca.name || ca.name !== targetName) return true;
          // 名字匹配，若调用方提供了 id 且记录里有 id，则 id 也要匹配
          if (targetId != null && ca.id != null && ca.id !== targetId) return true;
          return false;
        });
        removed = rec.coAuthors.length < before;
        if (!removed) return null;      // 无变化 → 跳过写入
        finalCoAuthors = rec.coAuthors;
        return formatJsonArray(pagesList);
      },
      'Remove co-author ' + targetName + ' from ' + pagePath
    );

    if (!removed) {
      return json({ error: '该用户不是共同创作者' }, 404);
    }

    return json({ success: true, coAuthors: finalCoAuthors });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}