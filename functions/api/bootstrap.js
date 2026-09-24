// ==============================================================
// functions/api/bootstrap.js
// GET /api/bootstrap
// 只返回当前登录用户，不再包含全站角色列表（角色改由 /api/roles 提供）
// ==============================================================

import { json, getUserFromRequest } from '../_lib/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  //  session 清理：随机采样触发（约 1% 的请求）
  //
  //  ⚠️ 已知局限：
  //    · 高 QPS 下会同时触发多次清理 —— 每次清 100 条，重复清理相同数据
  //    · 低 QPS 下可能几天不触发
  //  更可靠的方案：用 Cloudflare Cron Trigger 定时跑
  //    （Pages Functions 也支持定时触发，见 wrangler.toml）
  //  当前保留随机采样：简单、够用、对独立站点足够。
  if (Math.random() < 0.01) {
    context.waitUntil(
      env.DB.prepare(
        "DELETE FROM sessions WHERE expires_at < ? LIMIT 100"
      ).bind(new Date().toISOString()).run().catch(function() {})
    );
  }

  //  清理一周前的删除日志（同 session 清理，随机采样）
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