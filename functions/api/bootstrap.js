// GET /api/bootstrap —— 只返回当前登录用户
// 全站角色列表已拆到 /api/roles

import { json, getUserFromRequest } from '../_lib/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  // 惰性清理：距上次清理超过 1 小时才触发
  // 高 QPS 下首个请求触发后一小时不再触发；低 QPS 下有人访问就会检查
  // context.waitUntil 保证不阻塞响应
  (function scheduleCleanup() {
    context.waitUntil(
      (async function() {
        try {
          const now = Date.now();
          const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

          // 表不存在时静默跳过（首次部署 / 新 fork）
          let row = null;
          try {
            row = await env.DB.prepare(
              "SELECT value FROM meta WHERE key = 'last_cleanup'"
            ).first();
          } catch (e) {
            console.warn('[bootstrap] meta 表不可用，跳过清理:', e.message);
            return;
          }
          const last = row ? Number(row.value) || 0 : 0;

          if (now - last < CLEANUP_INTERVAL_MS) return;

          // 先写时间戳，防止并发请求重复触发
          // 不保证严格原子，最坏情况几个请求各删 100 条，幂等无害
          await env.DB.prepare(
            "INSERT OR REPLACE INTO meta (key, value) VALUES ('last_cleanup', ?)"
          ).bind(String(now)).run();

          // session 清理：单次最多 1000 条，剩余的留给下次清理周期
          // 用 LIMIT 1000 是为了防止单条 SQL 在大表上超时
          await env.DB.prepare(
            "DELETE FROM sessions WHERE token IN (" +
            "  SELECT token FROM sessions WHERE expires_at < ? LIMIT 1000" +
            ")"
          ).bind(new Date().toISOString()).run();

          // 删除日志清理：同样一次 1000 条
          await env.DB.prepare(
            "DELETE FROM forum_delete_log WHERE rowid IN (" +
            "  SELECT rowid FROM forum_delete_log WHERE deleted_at < ? LIMIT 1000" +
            ")"
          ).bind(now - 7 * 24 * 60 * 60 * 1000).run();

          // 错误日志清理：保留最近 7 天
          await env.DB.prepare(
            "DELETE FROM error_logs WHERE rowid IN (" +
            "  SELECT rowid FROM error_logs WHERE created_at < ? LIMIT 1000" +
            ")"
          ).bind(now - 7 * 24 * 60 * 60 * 1000).run();
        } catch (e) {
          console.error('[bootstrap] cleanup failed:', e.message);
        }
      })()
    );
  })();

  let userInfo = null;
  try {
    const user = await getUserFromRequest(request, env);
    if (user) {
      const row = await env.DB.prepare(
        'SELECT id, username, bio, bio_css, avatar_url, is_admin, is_owner, former_owner, created_at, tab_size, show_frame FROM users WHERE id = ?'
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
          tab_size: row.tab_size || 2,
          show_frame: row.show_frame !== 0
        };
      }

      // 记录最后活跃（30 分钟节流）：一天最多写 48 次/用户
      if (user) {
        const nowTs = Date.now();
        if (nowTs - (user.lastActiveAt || 0) > 30 * 60 * 1000) {
          context.waitUntil(
            env.DB.prepare('UPDATE users SET last_active_at = ? WHERE id = ?')
              .bind(nowTs, user.id).run().catch(function() {})
          );
        }
      }
    }
  } catch (e) {
    // 保持 null
  }

  return json({ user: userInfo });
}