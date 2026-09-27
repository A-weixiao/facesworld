// ==============================================================
// functions/api/bootstrap.js
// GET /api/bootstrap
// 只返回当前登录用户，不再包含全站角色列表（角色改由 /api/roles 提供）
// ==============================================================

import { json, getUserFromRequest } from '../_lib/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  // 定期清理：用 D1 时间戳惰性触发（替代随机采样）
  //
  //  任意请求进来检查"距上次清理是否超过 1 小时"。
  //  高 QPS 下第一个请求触发后一小时不再触发；
  //  低 QPS 下只要有人访问就会检查，不会"几天不触发"。
  //
  //  context.waitUntil 保证不阻塞响应。
  (function scheduleCleanup() {
    context.waitUntil(
      (async function () {
        try {
          var now = Date.now();
          var CLEANUP_INTERVAL_MS = 60 * 60 * 1000;   // 1 小时

          //  容错：表不存在时静默跳过（首次部署或新 fork 的站点）
          var row = null;
          try {
            row = await env.DB.prepare(
              "SELECT value FROM meta WHERE key = 'last_cleanup'"
            ).first();
          } catch (e) {
            // 表不存在 / 其他 D1 错误
            console.warn('[bootstrap] meta 表不可用，跳过清理:', e.message);
            return;
          }
          var last = row ? Number(row.value) || 0 : 0;

          if (now - last < CLEANUP_INTERVAL_MS) return;

          // 先写时间戳，防止并发请求重复触发
          // （不保证严格原子，但最坏情况是几个请求各删 100 条，幂等无害）
          await env.DB.prepare(
            "INSERT OR REPLACE INTO meta (key, value) VALUES ('last_cleanup', ?)"
          ).bind(String(now)).run();

          //  session 清理：循环批删，每轮 100 条，最多 20 轮
          //    每轮之间不等待（D1 是串行的，await 已经保证顺序）
          var maxRounds = 20;
          for (var ri = 0; ri < maxRounds; ri++) {
            var r = await env.DB.prepare(
              "DELETE FROM sessions WHERE token IN (" +
              "  SELECT token FROM sessions WHERE expires_at < ? LIMIT 100" +
              ")"
            ).bind(new Date().toISOString()).run();
            if (!r.meta || r.meta.changes < 100) break;
          }

          //  删除日志清理：同样循环
          for (var rj = 0; rj < maxRounds; rj++) {
            var r2 = await env.DB.prepare(
              "DELETE FROM forum_delete_log WHERE rowid IN (" +
              "  SELECT rowid FROM forum_delete_log WHERE deleted_at < ? LIMIT 100" +
              ")"
            ).bind(now - 7 * 24 * 60 * 60 * 1000).run();
            if (!r2.meta || r2.meta.changes < 100) break;
          }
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

      //  记录最后活跃时间（30 分钟节流）
      //    平衡点：
      //      · 6 小时太长 —— "最近活跃"会冻结
      //      · 每次请求都写 —— D1 写配额爆炸
      //    30 分钟是经验值：一天最多写 48 次/用户
      if (user) {
        var nowTs = Date.now();
        if (nowTs - (user.lastActiveAt || 0) > 30 * 60 * 1000) {
          context.waitUntil(
            env.DB.prepare('UPDATE users SET last_active_at = ? WHERE id = ?')
              .bind(nowTs, user.id).run().catch(function () {})
          );
        }
      }
    }
  } catch (e) {
    // 保持 null
  }

  return json({ user: userInfo });
}