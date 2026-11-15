// POST /api/warn-user  { targetId, level, reason? }
//   或 { action: 'revoke', id }
// 权限：管理员 / 站长。撤销警告仅站长可用。
//
// level 三选一：
//   'remind'       提醒。不记录影响账号状态，但写库供管理员查证
//   'warn'         警告
//   'severe_warn'  严重警告
//
// 警告不是"限制"，故不需要投票。

import { json, requireModerator, readJsonBody } from '../_lib/auth.js';
import { sendMessage } from '../_lib/messages.js';
import { logAction } from '../_lib/admin-log.js';

const VALID_LEVELS = ['remind', 'warn', 'severe_warn'];
const LEVEL_LABEL = {
  remind: '提醒',
  warn: '警告',
  severe_warn: '严重警告',
};
const MAX_REASON = 500;

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireModerator(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  // 撤销模式仅站长可用
  if (body.action === 'revoke') {
    if (!user.is_owner) {
      return json({ error: '只有站长可以撤销警告' }, 403);
    }
    return await handleRevoke(context, env, user, body);
  }

  const targetId = Number(body.targetId);
  const level = String(body.level || '').trim();
  const reason = String(body.reason || '')
    .trim()
    .slice(0, MAX_REASON);

  if (!Number.isFinite(targetId) || targetId <= 0 || targetId !== Math.floor(targetId)) {
    return json({ error: '目标用户 ID 不正确' }, 400);
  }
  if (VALID_LEVELS.indexOf(level) === -1) {
    return json({ error: '警告类型不合法' }, 400);
  }

  const target = await env.DB.prepare('SELECT id, username, is_owner FROM users WHERE id = ?')
    .bind(targetId)
    .first();
  if (!target) return json({ error: '用户不存在' }, 404);
  if (target.is_owner) return json({ error: '不能对站长使用此功能' }, 403);
  if (target.id === user.id) return json({ error: '不能对自己使用此功能' }, 400);

  try {
    const now = Date.now();
    const result = await env.DB.prepare(
      'INSERT INTO user_warnings ' +
        '(user_id, level, reason, issued_by, issued_by_name, issued_at) ' +
        'VALUES (?, ?, ?, ?, ?, ?)',
    )
      .bind(targetId, level, reason || null, user.id, user.username, now)
      .run();

    const warnId = result.meta && result.meta.last_row_id;

    await logAction(env, user, {
      action: 'warn_' + level,
      targetType: 'user',
      targetId: String(targetId),
      targetName: target.username,
      details: { reason: reason || '', warnId: warnId },
    });

    // 站内消息通知。发送失败不影响主流程。
    const label = LEVEL_LABEL[level];
    let msg = '你收到一条' + label + '。\n\n';
    if (reason) msg += '原因：' + reason + '\n\n';
    msg += '—— ' + user.username;

    try {
      context.waitUntil(sendMessage(env, targetId, msg, null));
    } catch (e) {
      console.warn('[warn-user] 发送通知失败:', e.message);
    }

    return json({
      success: true,
      id: warnId,
      level: level,
      levelLabel: label,
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

async function handleRevoke(context, env, user, body) {
  const id = Number(body.id);
  if (!Number.isFinite(id) || id <= 0 || id !== Math.floor(id)) {
    return json({ error: 'ID 不正确' }, 400);
  }

  const row = await env.DB.prepare('SELECT id, user_id, revoked_at FROM user_warnings WHERE id = ?')
    .bind(id)
    .first();
  if (!row) return json({ error: '警告记录不存在' }, 404);
  if (row.revoked_at) return json({ error: '该警告已被撤销' }, 409);

  const now = Date.now();
  await env.DB.prepare('UPDATE user_warnings SET revoked_at = ?, revoked_by = ? WHERE id = ?')
    .bind(now, user.id, id)
    .run();

  await logAction(env, user, {
    action: 'warn_revoke',
    targetType: 'user',
    targetId: String(row.user_id),
    details: { warnId: id },
  });

  // 通知被警告用户
  try {
    context.waitUntil(
      sendMessage(
        env,
        row.user_id,
        '你之前收到的一条警告已被站长撤销。\n\n—— ' + user.username,
        null,
      ),
    );
  } catch (e) {
    console.warn('[warn-user] 撤销通知失败:', e.message);
  }

  return json({ success: true, revoked: id });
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
