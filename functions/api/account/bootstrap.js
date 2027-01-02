// GET /api/account/bootstrap —— 仅返回当前登录用户
// 权限：公开
// 全站角色列表由 /api/meta/roles 提供，本接口不再包含
//
// 附带职责：以惰性方式触发过期数据清理（每小时最多一次）

import { getUserFromRequest } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { emailPenaltyStage } from '../../_lib/email-penalty.js';
import { listUserEmails } from '../../_lib/user-emails.js';

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

// 邮箱掩码：a***@example.com。前端只用于展示"已绑定 xxx"，
// 完整地址不下发，避免被 XSS 或抓包直接拿到。
function maskEmail(email) {
  const e = String(email || '').trim();
  if (!e || e.indexOf('@') < 0) return '';
  const [name, domain] = e.split('@');
  if (name.length <= 1) return '*@' + domain;
  return name[0] + '***@' + domain;
}

// 惰性清理：距上次清理超过 1 小时才触发。
// 高 QPS 下首个请求触发后一小时不再触发；低 QPS 下有人访问即检查。
// context.waitUntil 保证不阻塞响应。
function scheduleCleanup(context, env) {
  context.waitUntil(
    (async function () {
      try {
        const now = Date.now();

        // 表不存在时静默跳过（首次部署或新 fork）
        let row = null;
        try {
          row = await env.DB.prepare("SELECT value FROM meta WHERE key = 'last_cleanup'").first();
        } catch (e) {
          console.warn('[bootstrap] meta 表不可用，跳过清理:', e.message);
          return;
        }
        const last = row ? Number(row.value) || 0 : 0;

        if (now - last < CLEANUP_INTERVAL_MS) return;

        // 先写入时间戳，防止并发请求重复触发。
        // 不保证严格原子，最坏情况数个请求各删 100 条，幂等无害。
        await env.DB.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('last_cleanup', ?)")
          .bind(String(now))
          .run();

        // 单次清理上限为 1000 条，剩余记录留待下一周期。
        // 使用 LIMIT 防止单条 SQL 在大表上超时。
        await env.DB.prepare(
          'DELETE FROM sessions WHERE token IN (' +
            '  SELECT token FROM sessions WHERE expires_at < ? LIMIT 1000' +
            ')',
        )
          .bind(new Date().toISOString())
          .run();

        await env.DB.prepare(
          'DELETE FROM forum_delete_log WHERE rowid IN (' +
            '  SELECT rowid FROM forum_delete_log WHERE deleted_at < ? LIMIT 1000' +
            ')',
        )
          .bind(now - 7 * 24 * 60 * 60 * 1000)
          .run();

        await env.DB.prepare(
          'DELETE FROM error_logs WHERE rowid IN (' +
            '  SELECT rowid FROM error_logs WHERE created_at < ? LIMIT 1000' +
            ')',
        )
          .bind(now - 7 * 24 * 60 * 60 * 1000)
          .run();
      } catch (e) {
        console.error('[bootstrap] cleanup failed:', e.message);
      }
    })(),
  );
}

export async function onRequestGet(context) {
  const { request, env } = context;

  scheduleCleanup(context, env);

  let userInfo = null;
  try {
    const user = await getUserFromRequest(request, env);
    if (user) {
      let row = null;
      try {
        row = await env.DB.prepare(
          'SELECT id, username, bio, bio_css, avatar_url, is_admin, is_owner, former_owner, created_at, tab_size, show_frame, style_plugin_id, review_prefs FROM users WHERE id = ?',
        )
          .bind(user.id)
          .first();
      } catch (e) {
        // style_plugin_id 列可能还没建（老环境尚未迁移）。
        //
        // 不能因为这个可选列让整个 SELECT 失败 —— 那样用户连登录态都拿不到，
        // 表现为"登录了但页面显示未登录"。退回不含该列的查询。
        console.warn('[bootstrap] 含 style_plugin_id 的查询失败，退回基础查询:', e && e.message);
        row = await env.DB.prepare(
          'SELECT id, username, bio, bio_css, avatar_url, is_admin, is_owner, former_owner, created_at, tab_size, show_frame, review_prefs FROM users WHERE id = ?',
        )
          .bind(user.id)
          .first();
      }
      if (row) {
        // 查出该账号的全部已绑邮箱（user_emails 表，支持多邮箱）
        let emailList = [];
        try {
          emailList = await listUserEmails(env, row.id);
        } catch (e) {
          console.warn('[bootstrap] 读取邮箱列表失败:', e && e.message);
        }
        const primaryEmail = emailList.length ? emailList[0].email : '';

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
          // 邮箱只回显掩码。
          //
          // 这里原先写着"完整地址不下发"，但实际给了 email: primaryEmail ——
          // 注释与代码相反。bootstrap 在每个页面加载时都会调用，把完整邮箱
          // 塞进每一份响应里没有必要：前端判断"是否已绑定"只用到布尔与掩码，
          // 需要完整地址时去 /api/account/user-emails 取。
          //
          // emails 数组同理：前端从不读它（user-page.js 读的是
          // /api/account/user-emails 的 res.emails），它只是让每份 bootstrap
          // 响应都多带一份完整邮箱列表。已删除。
          emailMasked: maskEmail(primaryEmail),
          emailBound: emailList.length > 0,
          emailCount: emailList.length,
          emailPenaltyStage: emailPenaltyStage({
            email: primaryEmail,
            is_owner: !!row.is_owner,
            banned: user.banned,
            muted: user.muted,
            created_at: Number(row.created_at) || 0,
          }).stage,
          // 用户选定的样式插件 id（downloads.id）。空串表示不使用。
          // 列缺失时 row.style_plugin_id 是 undefined，统一成空串。
          stylePluginId: row.style_plugin_id || '',
          review_prefs: row.review_prefs
            ? JSON.parse(row.review_prefs)
            : { draft: true, image: true, tag: true, download: true },
        };
      }

      // 记录最后活跃时间，30 分钟节流。单用户每日最多写入 48 次。
      const nowTs = Date.now();
      if (nowTs - (user.lastActiveAt || 0) > 30 * 60 * 1000) {
        context.waitUntil(
          env.DB.prepare('UPDATE users SET last_active_at = ? WHERE id = ?')
            .bind(nowTs, user.id)
            .run()
            .catch(function () {}),
        );
      }
    }
  } catch (e) {
    // 保持 null
  }

  return json({ user: userInfo });
}
