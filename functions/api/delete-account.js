// POST /api/delete-account  { password }
// 权限：登录用户
// 限流：按用户，每小时 5 次
//
// 注销流程：删除 users 表记录与 sessions 记录，用户名立即释放。
//
// pages / drafts 索引记录不删除，保留 authorId 与 author 快照。前端通过
// /api/roles 的 activeUserIds 判断用户已注销，渲染为 de-registered。
// 注销后用户名可被新用户重新注册；旧页面的作者不会指向新用户
// （id 不同）。

import { json, requireLogin, readJsonBody, hashPassword, makeClearCookie } from '../_lib/auth.js';
import { getInstallationToken, getFileMeta, deleteFile } from '../_lib/github.js';
import { checkRateLimit } from '../_lib/ratelimit.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const rl = await checkRateLimit(env, 'delacct:' + user.id, 60 * 60 * 1000, 5);
  if (!rl.ok) {
    return json({ error: '操作过于频繁，请稍后再试' }, 429);
  }

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const password = body.password || '';
  if (!password) return json({ error: '请输入密码' }, 400);

  const row = await env.DB.prepare(
    'SELECT password_hash, password_salt, avatar_url, is_owner, ban_until FROM users WHERE id = ?',
  )
    .bind(user.id)
    .first();
  if (!row) return json({ error: '用户不存在' }, 404);

  // 封禁期间不允许注销
  const banUntil = Number(row.ban_until) || 0;
  if (banUntil > Date.now()) {
    return json(
      {
        error: '账号处于封禁期，暂时无法注销。请等待封禁解除后再试。',
      },
      403,
    );
  }

  // 现任站长不允许直接注销
  if (row.is_owner) {
    return json(
      {
        error:
          '现任站长不能注销账号。请先到任一用户页面使用「接替站长身份」，把站长身份交给他人后再注销。',
      },
      400,
    );
  }

  // 兜底：is_owner 被异常置 0 时，若站点已无任何站长则拒绝
  const ownerCount = await env.DB.prepare(
    'SELECT COUNT(*) AS c FROM users WHERE is_owner = 1',
  ).first();
  if (!ownerCount || ownerCount.c === 0) {
    return json(
      {
        error: '当前站点没有其他站长，无法注销此账号。请先任命一位站长。',
      },
      400,
    );
  }

  const hash = await hashPassword(password, row.password_salt);
  if (hash !== row.password_hash) {
    return json({ error: '密码错误' }, 401);
  }

  const avatarUrl = row.avatar_url || null;

  try {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
    ]);
  } catch (e) {
    return json({ error: '注销失败：' + e.message }, 500);
  }

  // 删除头像文件，失败不影响注销流程
  if (avatarUrl) {
    try {
      // 仅接受 avatars/user-{id}.{ext} 格式，拒绝任何包含 .. 的路径
      const clean = avatarUrl.replace(/^\//, '').split('?')[0];
      const expectedPrefix = 'avatars/user-' + user.id + '.';
      if (
        clean.indexOf(expectedPrefix) === 0 &&
        /^avatars\/user-\d+\.(png|jpe?g|gif|webp)$/i.test(clean)
      ) {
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

  return json({ success: true }, 200, { 'Set-Cookie': makeClearCookie('sid', env) });
}

// Pages 部署兼容：只导出 onRequestPost 的路由在本站的构建形态下不会被
// 注册（实测 POST 返回 404），而导出 onRequest 的路由正常。此处补一个
// 方法感知的分发入口，避免把 GET 也错误地送进 POST 处理器。
export async function onRequest(context) {
  const method = context.request.method;
  if (method !== 'POST') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'POST', 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  return onRequestPost(context);
}
