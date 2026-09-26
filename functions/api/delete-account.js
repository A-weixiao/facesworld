// ==============================================================
// functions/api/delete-account.js
// POST /api/delete-account   body: { password }
// 注销账号：删除 users + sessions 记录，用户名立即释放
//
//  页面/草稿的索引记录不删。pages.json / drafts.json 里仍然保留
//  authorId 和 author，但用户已不存在。
//  前端通过 window.fw.authorIsAlive（对比 /api/roles 的
//  activeUserIds / activeUsernames）判断，把找不到的用户
//  渲染成 "de-registered"。
//
//  结果：历史记录完整保留，用户名可被新用户重新注册，
//  旧页面的作者不会指向新用户（因为 id 不同）。
//
//  注意：注销后用户名会被释放，可被新用户注册。
//  sandbox.js 里 "d.author === fw.getCurrentUser().username" 的回退判断
//  只对 authorId == null 的旧数据有效。
//  这不会造成安全漏洞，但历史记录里会出现同名不同人的情况。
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
    'SELECT password_hash, password_salt, avatar_url, is_owner FROM users WHERE id = ?'
  ).bind(user.id).first();
  if (!row) return json({ error: '用户不存在' }, 404);

  //  现任站长不允许直接注销
  if (row.is_owner) {
    return json({
      error: '现任站长不能注销账号。请先到任一用户页面使用「接替站长身份」，把站长身份交给他人后再注销。'
    }, 400);
  }

  //  最后一站长保护：即使 is_owner 被异常改成 0，只要站点还没有其他站长，就拒绝
  const ownerCount = await env.DB.prepare(
    'SELECT COUNT(*) AS c FROM users WHERE is_owner = 1'
  ).first();
  if (!ownerCount || ownerCount.c === 0) {
    return json({
      error: '当前站点没有其他站长，无法注销此账号。请先任命一位站长。'
    }, 400);
  }

  const hash = await hashPassword(password, row.password_salt);
  if (hash !== row.password_hash) {
    return json({ error: '密码错误' }, 401);
  }

  // ---- 删除用户及其 session ----
  var avatarUrl = row.avatar_url || null;

  try {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id)
    ]);
  } catch (e) {
    return json({ error: '注销失败：' + e.message }, 500);
  }

  //  删头像文件（失败不影响注销）
  if (avatarUrl) {
    try {
      // 只接受 avatars/ 开头的路径，防止误删
      var clean = avatarUrl.replace(/^\//, '').split('?')[0];
      // user-{数字}.{ext}：不给 .. 留任何空间
      var expectedPrefix = 'avatars/user-' + user.id + '.';
      if (clean.indexOf(expectedPrefix) === 0 &&
          /^avatars\/user-\d+\.(png|jpe?g|gif|webp)$/i.test(clean)) {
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