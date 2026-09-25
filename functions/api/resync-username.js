// ==============================================================
// functions/api/resync-username.js
// POST /api/resync-username   body: { username }
// 站长专用：重新同步某个用户名到 pages / drafts / forum_comments
// 用于修复 change-username 部分失败的残局
// ==============================================================

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, safeUpdate
} from '../_lib/github.js';
import { listPages, upsertPage } from '../_lib/pages.js';

const DRAFTS_FILE = 'drafts.json';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);
  if (!user.is_owner) return json({ error: '只有站长可以执行' }, 403);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const username = (body.username || '').trim();
  if (!username) return json({ error: '缺少用户名' }, 400);

  // 查这个用户当前的名字和 id
  const target = await env.DB.prepare(
    'SELECT id, username FROM users WHERE username = ?'
  ).bind(username).first();
  if (!target) return json({ error: '用户不存在' }, 404);

  const token = await getInstallationToken(env);
  var pagesChanged = 0;
  var draftsChanged = 0;
  var commentsChanged = 0;

  // 1. 同步 pages：authorId 匹配的，author 改成当前名字
  try {
    const allPages = await listPages(env);
    for (var i = 0; i < allPages.length; i++) {
      var rec = allPages[i];
      var changed = false;
      if (rec.authorId === target.id && rec.author !== target.username) {
        rec.author = target.username;
        changed = true;
      }
      if (Array.isArray(rec.coAuthors)) {
        rec.coAuthors.forEach(function (ca) {
          if (ca && ca.id === target.id && ca.name !== target.username) {
            ca.name = target.username;
            changed = true;
          }
        });
      }
      if (changed) {
        await upsertPage(env, rec);
        pagesChanged++;
      }
    }
  } catch (e) {
    return json({ error: 'pages 同步失败：' + e.message, partial: true }, 500);
  }

  // 2. 同步 drafts.json
  try {
    const rawDrafts = await getFileRaw(token, DRAFTS_FILE);
    if (rawDrafts) {
      var drafts = JSON.parse(rawDrafts);
      if (Array.isArray(drafts)) {
        var draftsAny = false;
        drafts.forEach(function (d) {
          if (d.authorId === target.id && d.author !== target.username) {
            d.author = target.username;
            draftsAny = true;
            draftsChanged++;
          }
          if (Array.isArray(d.coAuthors)) {
            d.coAuthors.forEach(function (ca) {
              if (ca && ca.id === target.id && ca.name !== target.username) {
                ca.name = target.username;
                draftsAny = true;
                draftsChanged++;
              }
            });
          }
        });
        if (draftsAny) {
          await safeUpdate(
            token,
            DRAFTS_FILE,
            function () { return formatJsonArray(drafts); },
            'Resync username in drafts: ' + username
          );
        }
      }
    }
  } catch (e) {
    console.warn('[resync] drafts 同步失败:', e.message);
  }

  // 3. 同步 forum_comments
  try {
    const res = await env.DB.prepare(
      'UPDATE forum_comments SET author = ? WHERE author_id = ?'
    ).bind(target.username, target.id).run();
    commentsChanged = (res.meta && res.meta.changes) || 0;
  } catch (e) {
    console.warn('[resync] comments 同步失败:', e.message);
  }

  return json({
    success: true,
    username: target.username,
    stats: {
      pagesChanged: pagesChanged,
      draftsChanged: draftsChanged,
      commentsChanged: commentsChanged
    }
  });
}