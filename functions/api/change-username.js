// ==============================================================
// functions/api/change-username.js
// POST /api/change-username   body: { newUsername, password }
//
//  改用户名涉及全站数据同步：
//    · users 表
//    · pages.json 里所有 authorId === userId 的 author 字段
//    · pages.json 里 coAuthors 数组里 id === userId 的 name 字段
//    · drafts.json 同上
//    · forum_comments 表里的 author 字段（按 author_id 匹配）
//
//  头像路径用 id 命名（avatars/user-{id}.ext），不受影响。
// ==============================================================

import {
  getUserFromRequest, json, hashPassword,
  validateUsername, formatJsonArray
} from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, safeUpdate
} from '../_lib/github.js';
import { listPages, scheduleMirror } from '../_lib/pages.js';
import { checkRateLimit } from '../_lib/ratelimit.js';

const DRAFTS_FILE = 'drafts.json';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  //  限流：按用户，24 小时 2 次
  //    改用户名触发大量 D1 + GitHub API 操作，必须限流
  const rl = await checkRateLimit(env, 'chuname:' + user.id, 24 * 60 * 60 * 1000, 2);
  if (!rl.ok) {
    return json({ error: '改用户名过于频繁，请稍后再试' }, 429);
  }

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const newUsername = (body.newUsername || '').trim();
  const password = body.password || '';

  if (!newUsername) return json({ error: '请填写新用户名' }, 400);
  if (!password) return json({ error: '请输入密码' }, 400);
  if (newUsername === user.username) {
    return json({ error: '新用户名和当前用户名相同' }, 400);
  }

  const uErr = validateUsername(newUsername);
  if (uErr) return json({ error: uErr }, 400);

  try {
    // 拿当前用户的密码 hash
    const row = await env.DB.prepare(
      'SELECT password_hash, password_salt FROM users WHERE id = ?'
    ).bind(user.id).first();
    if (!row) return json({ error: '用户不存在' }, 404);

    const hash = await hashPassword(password, row.password_salt);
    if (hash !== row.password_hash) {
      return json({ error: '密码错误' }, 401);
    }

    // 检查新用户名是否已被占用
    const taken = await env.DB.prepare(
      'SELECT id FROM users WHERE username = ?'
    ).bind(newUsername).first();
    if (taken) return json({ error: '新用户名已被占用' }, 409);

    const oldUsername = user.username;

    // ---- 1. 更新 users 表 ----
    await env.DB.prepare(
      'UPDATE users SET username = ? WHERE id = ?'
    ).bind(newUsername, user.id).run();

    // ---- 2. 更新 D1 pages（批量）----
    const token = await getInstallationToken(env);

    var partialFail = [];
    var pagesChanged = 0;
    try {
      const allPages = await listPages(env);
      var statements = [];

      for (var pi = 0; pi < allPages.length; pi++) {
        var rec = allPages[pi];
        var changed = false;

        if (rec.authorId === user.id && rec.author === oldUsername) {
          rec.author = newUsername;
          changed = true;
        }

        if (Array.isArray(rec.coAuthors)) {
          rec.coAuthors.forEach(function (ca) {
            if (!ca || typeof ca !== 'object') return;
            if (ca.id === user.id && ca.name === oldUsername) {
              ca.name = newUsername;
              changed = true;
            }
          });
        }

        if (changed) {
          statements.push(
            env.DB.prepare(
              'UPDATE pages SET author = ?, co_authors = ? WHERE path = ?'
            ).bind(
              rec.author || '',
              JSON.stringify(rec.coAuthors || []),
              rec.path
            )
          );
          pagesChanged++;
        }
      }

      //  分批提交（D1 batch 单次有大小上限，用 100 一批）
      var BATCH_SIZE = 100;
      for (var bi = 0; bi < statements.length; bi += BATCH_SIZE) {
        var slice = statements.slice(bi, bi + BATCH_SIZE);
        await env.DB.batch(slice);
      }
    } catch (e) {
      console.warn('[change-username] pages 更新失败:', e.message);
      partialFail.push('pages');
    }

    // ---- 2b. 更新 drafts.json ----
    var draftsChanged = 0;
    try {
      const rawDrafts = await getFileRaw(token, DRAFTS_FILE);
      if (rawDrafts) {
        let drafts;
        try { drafts = JSON.parse(rawDrafts); }
        catch (e) { drafts = null; }

        if (Array.isArray(drafts)) {
          var draftsChangedAny = false;
          drafts.forEach(function (rec) {
            if (rec.authorId === user.id && rec.author === oldUsername) {
              rec.author = newUsername;
              draftsChangedAny = true;
              draftsChanged++;
            }
            if (Array.isArray(rec.coAuthors)) {
              rec.coAuthors.forEach(function (ca) {
                if (!ca || typeof ca !== 'object') return;
                if (ca.id === user.id && ca.name === oldUsername) {
                  ca.name = newUsername;
                  draftsChangedAny = true;
                  draftsChanged++;
                }
              });
            }
          });

          if (draftsChangedAny) {
            await safeUpdate(
              token,
              DRAFTS_FILE,
              function () { return formatJsonArray(drafts); },
              'Rename author in drafts: ' + oldUsername + ' → ' + newUsername
            );
          }
        }
      }
    } catch (e) {
      console.warn('[change-username] drafts.json 更新失败:', e.message);
      partialFail.push('drafts');
    }

    // ---- 3. 更新 forum_comments ----
    var commentsChanged = 0;
    try {
      const res = await env.DB.prepare(
        'UPDATE forum_comments SET author = ? WHERE author_id = ?'
      ).bind(newUsername, user.id).run();
      commentsChanged = (res.meta && res.meta.changes) || 0;
    } catch (e) {
      console.warn('[change-username] forum_comments 更新失败:', e.message);
      partialFail.push('comments');
    }

    if (pagesChanged > 0) {
      scheduleMirror(token, env, context);
    }

    return json({
      success: true,
      username: newUsername,
      partial: partialFail.length > 0,
      partialFail: partialFail,
      stats: {
        pagesChanged: pagesChanged,
        draftsChanged: draftsChanged,
        commentsChanged: commentsChanged
      }
    });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}