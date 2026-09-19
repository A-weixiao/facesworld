// ==============================================================
// functions/api/delete-account.js
// POST /api/delete-account   body: { password }
// 注销账号：删除 users + sessions 记录，用户名立即释放
//
// ★ 页面/草稿的索引记录不删。pages.json / drafts.json 里仍然保留
//   authorId 和 author，但用户已不存在。
//   前端通过 window.fw.authorIsAlive（对比 /api/roles 的
//   activeUserIds / activeUsernames）判断，把找不到的用户
//   渲染成 "de-registered"。
//
//   结果：历史记录完整保留，用户名可被新用户重新注册，
//   旧页面的作者不会指向新用户（因为 id 不同）。
// ==============================================================

import {
  json, getUserFromRequest, hashPassword
} from '../_lib/auth.js';
import {
  getInstallationToken, getFileMeta, deleteFile
} from '../_lib/github.js';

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

  // ---- 删除用户及其 session ----
  // ★ 先读 avatar_url（删用户后就查不到了）
  var avatarUrl = null;
  try {
    var row2 = await env.DB.prepare(
      'SELECT avatar_url FROM users WHERE id = ?'
    ).bind(user.id).first();
    if (row2 && row2.avatar_url) avatarUrl = row2.avatar_url;
  } catch (e) {}

  try {
    await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id).run();
    await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id).run();
  } catch (e) {
    return json({ error: '注销失败：' + e.message }, 500);
  }

  // ★ 删头像文件（失败不影响注销）
  if (avatarUrl) {
    try {
      // 只接受 avatars/ 开头的路径，防止误删
      var clean = avatarUrl.replace(/^\//, '').split('?')[0];
      if (/^avatars\/[a-zA-Z0-9_\-\.]+\.(png|jpe?g|gif|webp)$/i.test(clean)) {
        const token = await getInstallationToken(env);
        const meta = await getFileMeta(token, clean);
        if (meta) {
          await deleteFile(token, clean, 'Delete avatar for ' + user.username, meta.sha);
        }
      }
    } catch (e) {
      // 不阻塞注销
    }
  }

  return json(
    { success: true },
    200,
    { 'Set-Cookie': 'sid=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0' }
  );
}