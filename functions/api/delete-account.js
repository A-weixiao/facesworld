// ==============================================================
// functions/api/delete-account.js
// POST /api/delete-account   body: { password }
// 注销账号：密码验证 + 无残留内容检查
// ==============================================================

import {
  json, getUserFromRequest, hashPassword,
  deleteSession, getCookie, makeClearCookie
} from '../_lib/auth.js';
import { getInstallationToken, getFileRaw } from '../_lib/github.js';

const PAGES_FILE  = 'pages.json';
const DRAFTS_FILE = 'drafts.json';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const password = body.password || '';
  if (!password) return json({ error: '请输入密码' }, 400);

  // ---- 验证密码 ----
  const row = await env.DB.prepare(
    'SELECT password_hash, password_salt FROM users WHERE id = ?'
  ).bind(user.id).first();
  if (!row) return json({ error: '用户不存在' }, 404);

  const hash = await hashPassword(password, row.password_salt);
  if (hash !== row.password_hash) {
    return json({ error: '密码错误' }, 401);
  }

  // ---- 检查是否有残留内容 ----
  try {
    const token = await getInstallationToken(env);

    const pagesRaw = await getFileRaw(token, PAGES_FILE);
    if (pagesRaw) {
      const pages = JSON.parse(pagesRaw);
      if (Array.isArray(pages)) {
        const mine = pages.filter(function(p) {
          return p.authorId === user.id || p.author === user.username;
        });
        if (mine.length > 0) {
          return json({
            error: '你还有 ' + mine.length + ' 个正式页面，无法注销。请先处理这些页面。'
          }, 400);
        }
      }
    }

    const draftsRaw = await getFileRaw(token, DRAFTS_FILE);
    if (draftsRaw) {
      const drafts = JSON.parse(draftsRaw);
      if (Array.isArray(drafts)) {
        const mine = drafts.filter(function(d) {
          return d.authorId === user.id || d.author === user.username;
        });
        if (mine.length > 0) {
          return json({
            error: '你还有 ' + mine.length + ' 个草稿，无法注销。请先在沙盒站删除这些草稿。'
          }, 400);
        }
      }
    }
  } catch (e) {
    return json({ error: '检查内容失败：' + e.message }, 500);
  }

  // ---- 删除用户及其 session ----
  try {
    await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id).run();
    await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id).run();
  } catch (e) {
    return json({ error: '删除失败：' + e.message }, 500);
  }

  return json(
    { success: true },
    200,
    { 'Set-Cookie': makeClearCookie('sid') }
  );
}