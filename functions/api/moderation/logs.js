// GET /api/moderation/logs?action=xxx&actorId=123&limit=100
// 权限：管理员 / 站长
// 用途：查询管理员操作日志

import { requireModerator } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';

const ACTION_LABELS = {
  review_approve: '审核通过',
  review_reject: '审核拒绝',
  warn_remind: '提醒',
  warn_warn: '警告',
  warn_severe: '严重警告',
  warn_revoke: '撤销警告',
  mute: '禁言',
  unmute: '解除禁言',
  ban: '封禁',
  unban: '解除封禁',
  ban_permanent: '永久封禁',
  report_delete: '删除评论',
  report_ignore: '忽略举报',
  page_move_vote: '页面移动投票',
  page_move_execute: '页面移动执行',
  page_delete: '删除页面',
  draft_delete: '删除草稿',
  set_admin: '任命/撤销管理员',
  set_trusted: '信任/取消信任',
  owner_transfer: '站长转交',
  migrate: '数据迁移',
};

export async function onRequestGet(context) {
  const { request, env } = context;

  const r = await requireModerator(request, env);
  if (r.error) return r.error;

  const url = new URL(request.url);
  const actionFilter = (url.searchParams.get('action') || '').trim();
  const actorIdFilter = Number(url.searchParams.get('actorId')) || null;
  // 上下界都要夹。SQLite 里负数 LIMIT 表示「无限制」，只夹上界会让
  // ?limit=-1 一次返回整张 admin_logs 表。
  const limitRaw = Number(url.searchParams.get('limit'));
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 500) : 100;

  try {
    let sql = 'SELECT * FROM admin_logs WHERE 1 = 1';
    const bind = [];

    if (actionFilter) {
      sql += ' AND action = ?';
      bind.push(actionFilter);
    }
    if (actorIdFilter) {
      sql += ' AND actor_id = ?';
      bind.push(actorIdFilter);
    }
    sql += ' ORDER BY created_at DESC LIMIT ?';
    bind.push(limit);

    const rows = await env.DB.prepare(sql)
      .bind(...bind)
      .all();

    const logs = (rows.results || []).map(function (row) {
      let details = null;
      if (row.details) {
        try {
          details = JSON.parse(row.details);
        } catch (e) {
          details = { _text: row.details };
        }
      }
      return {
        id: row.id,
        actorId: row.actor_id,
        actorName: row.actor_name,
        action: row.action,
        actionLabel: ACTION_LABELS[row.action] || row.action,
        targetType: row.target_type,
        targetId: row.target_id,
        targetName: row.target_name,
        details: details,
        createdAt: row.created_at,
      };
    });

    return json({ logs: logs });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
