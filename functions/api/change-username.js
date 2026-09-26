// ==============================================================
// functions/api/change-username.js
// POST /api/change-username   body: { newUsername, password }
//
//  只更新 users 表。
//
//  为什么不再同步 pages / drafts / comments 里的 author 快照：
//    · 前端渲染时一律用 authorId 查 D1 取当前用户名
//      （见 /api/roles 的 usernamesById + account.js 的 displayNameById）
//    · pages.json / drafts.json / forum_comments 里的 author 字段
//      降级为"历史快照"，仅供人工排查，不参与任何显示判断
//    · 改名 = 一次 UPDATE，无需 GitHub API、无需多步同步、不会 partial
// ==============================================================

import {
  getUserFromRequest, json, hashPassword, validateUsername
} from '../_lib/auth.js';
import { checkRateLimit } from '../_lib/ratelimit.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  //  限流：24 小时 2 次
  const rl = await checkRateLimit(env, 'chuname:' + user.id, 24 * 60 * 60 * 1000, 2);
  if (!rl.ok) {
    return json({ error: '改用户名过于频繁，24 小时内最多 2 次' }, 429);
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
    // 验证密码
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

    //  唯一的一步写入
    await env.DB.prepare(
      'UPDATE users SET username = ? WHERE id = ?'
    ).bind(newUsername, user.id).run();

    return json({
      success: true,
      username: newUsername,
      message: '改名成功。'
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}