// ==============================================================
// functions/api/owner-allow-move.js
// POST /api/owner-allow-move   body: { path }
// 站长对自己页面授权 allowMoveByAdmin = true
// ==============================================================

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, getFileMeta, putFile, safeUpdate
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
    return json({ error: '只有站长可以操作' }, 403);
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
    if (idx === -1) return json({ error: '找不到该页面' }, 404);

    var record = pages[idx];

    // ★ 只认 authorId；用户名可被重新注册，author 只是历史显示快照
    if (record.authorId == null) {
      return json({ error: '此页面缺少 authorId，无法验证作者身份' }, 400);
    }
    if (record.authorId !== user.id) {
      return json({ error: '只能授权自己创建的页面' }, 403);
    }

    // ★ safeUpdate 写回（自动重试）
    await safeUpdate(
      token,
      PAGES_FILE,
      function(pagesList) {
        var rec = null;
        for (var i = 0; i < pagesList.length; i++) {
          if (String(pagesList[i].path || '').replace(/^\//, '') === pagePath) {
            rec = pagesList[i];
            break;
          }
        }
        if (!rec) throw new Error('页面记录消失');
        rec.allowMoveByAdmin = true;
        delete rec.moveVotes;
        delete rec.moveVoteTarget;
        return formatJsonArray(pagesList);
      },
      'Owner allow move: ' + pagePath
    );

    return json({ success: true });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}