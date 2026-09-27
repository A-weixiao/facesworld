// ==============================================================
// functions/api/resync-username.js
// POST /api/resync-username   body: { username }
// 站长专用：手动修复残留的用户名快照
//
//  正常改名流程不需要它 —— 前端渲染时一律通过 authorId 查 D1
//  取当前用户名（见 account.js 的 displayNameById）
//
//  本接口只用于：
//    · 历史数据清理（把 pages / drafts 表里的旧 author 快照刷成新名）
//    · 排查问题时手动同步
//
//  如果 D1 已经和 users 表一致，跑这个不会出错，只是无操作
// ==============================================================

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';
import { getInstallationToken } from '../_lib/github.js';
import { listPages, upsertPage } from '../_lib/pages.js';
import {
  listDrafts, upsertDraft, scheduleDraftsMirror
} from '../_lib/drafts.js';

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

  // 2. 同步 D1 drafts 表
  try {
    const allDrafts = await listDrafts(env);
    var draftsAny = false;
    for (var di = 0; di < allDrafts.length; di++) {
      var d = allDrafts[di];
      if (d.authorId === target.id && d.author !== target.username) {
        d.author = target.username;
        await upsertDraft(env, d);
        draftsAny = true;
        draftsChanged++;
      }
    }
    if (draftsAny) {
      scheduleDraftsMirror(token, env, context);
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