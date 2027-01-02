// GET /api/moderation/warn-list?userId=123
// 权限：本人 / 管理员 / 站长
// 用途：查询某位用户的警告记录，并统计未撤销的各类警告数量

import { requireLogin } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const url = new URL(request.url);
  const targetId = Number(url.searchParams.get('userId'));
  if (!Number.isFinite(targetId) || targetId <= 0) {
    return json({ error: '用户 ID 不正确' }, 400);
  }

  const isSelf = user.id === targetId;
  const isModerator = user.is_owner || user.is_admin;
  if (!isSelf && !isModerator) {
    return json({ error: '只有本人或管理员可以查看' }, 403);
  }

  try {
    const rows = await env.DB.prepare(
      'SELECT id, level, reason, issued_by, issued_by_name, issued_at, ' +
        'revoked_at, revoked_by ' +
        'FROM user_warnings WHERE user_id = ? ORDER BY issued_at DESC LIMIT 100',
    )
      .bind(targetId)
      .all();

    const warnings = (rows.results || []).map(function (w) {
      return {
        id: w.id,
        level: w.level,
        reason: w.reason,
        issuedBy: w.issued_by,
        issuedByName: w.issued_by_name,
        issuedAt: w.issued_at,
        revokedAt: w.revoked_at || null,
        revokedBy: w.revoked_by || null,
      };
    });

    // 统计仅计算未撤销的记录
    let remindCount = 0,
      warnCount = 0,
      severeCount = 0;
    warnings.forEach(function (w) {
      if (w.revokedAt) return;
      if (w.level === 'remind') remindCount++;
      else if (w.level === 'warn') warnCount++;
      else if (w.level === 'severe_warn') severeCount++;
    });

    return json({
      warnings: warnings,
      stats: {
        remind: remindCount,
        warn: warnCount,
        severeWarn: severeCount,
        total: remindCount + warnCount + severeCount,
      },
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
