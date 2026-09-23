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

const PAGES_FILE  = 'pages.json';
const DRAFTS_FILE = 'drafts.json';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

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

    // ---- 2. 更新 pages.json / drafts.json ----
    const token = await getInstallationToken(env);

    const updateIndexFile = async function (filePath) {
      const raw = await getFileRaw(token, filePath);
      if (!raw) return { changed: 0 };
      let list;
      try { list = JSON.parse(raw); }
      catch (e) { return { changed: 0 }; }
      if (!Array.isArray(list)) return { changed: 0 };

      var changed = 0;
      await safeUpdate(
        token,
        filePath,
        function (records) {
          changed = 0;
          records.forEach(function (rec) {
            // 原作者字段：按 authorId 匹配
            if (rec.authorId === user.id && rec.author === oldUsername) {
              rec.author = newUsername;
              changed++;
            }
            // coAuthors 字段：按 id 匹配（有 id 的记录）
            if (Array.isArray(rec.coAuthors)) {
              rec.coAuthors.forEach(function (ca) {
                if (!ca || typeof ca !== 'object') return;
                if (ca.id === user.id && ca.name === oldUsername) {
                  ca.name = newUsername;
                  changed++;
                }
              });
            }
          });
          if (changed === 0) return null;
          return formatJsonArray(records);
        },
        'Rename author: ' + oldUsername + ' → ' + newUsername + ' (' + filePath + ')'
      );

      return { changed: changed };
    };

    var pagesChanged = 0;
    var draftsChanged = 0;
    try {
      var r1 = await updateIndexFile(PAGES_FILE);
      pagesChanged = r1.changed;
    } catch (e) {
      console.warn('[change-username] pages.json 更新失败:', e.message);
    }
    try {
      var r2 = await updateIndexFile(DRAFTS_FILE);
      draftsChanged = r2.changed;
    } catch (e) {
      console.warn('[change-username] drafts.json 更新失败:', e.message);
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
    }

    return json({
      success: true,
      username: newUsername,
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