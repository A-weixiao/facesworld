// ==============================================================
// functions/api/bootstrap.js
// GET /api/bootstrap
// 只返回当前登录用户，不再包含全站角色列表（角色改由 /api/roles 提供）
// ==============================================================

import { json, getUserFromRequest } from '../_lib/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  //  用 waitUntil 保证 session 清理在响应返回后仍能跑完
  if (Math.random() < 0.01) {
    context.waitUntil(
      env.DB.prepare(
        "DELETE FROM sessions WHERE expires_at < ? LIMIT 100"
      ).bind(new Date().toISOString()).run().catch(function() {})
    );
  }

  //  清理一周前的删除日志
  if (Math.random() < 0.01) {
    context.waitUntil(
      env.DB.prepare(
        'DELETE FROM forum_delete_log WHERE deleted_at < ? LIMIT 100'
      ).bind(Date.now() - 7 * 24 * 60 * 60 * 1000).run().catch(function() {})
    );
  }

  let userInfo = null;
  try {
    const user = await getUserFromRequest(request, env);
    if (user) {
      const row = await env.DB.prepare(
        'SELECT id, username, bio, bio_css, avatar_url, is_admin, is_owner, former_owner, created_at, tab_size FROM users WHERE id = ?'
      ).bind(user.id).first();
      if (row) {
        userInfo = {
          id: row.id,
          username: row.username,
          bio: row.bio || '啥也木有',
          bio_css: row.bio_css || '',
          avatar_url: row.avatar_url,
          is_admin: !!row.is_admin,
          is_owner: !!row.is_owner,
          former_owner: !!row.former_owner,
          created_at: row.created_at,
          tab_size: row.tab_size || 2
        };
      }
    }
  } catch (e) {
    // 保持 null
  }

  return json({ user: userInfo });
}