// POST /api/punish-user  { targetId, action: 'mute'|'ban'|'unmute'|'unban', durationMs?, permanent? }
// 权限：管理员 / 站长
//
// 站长直接执行。管理员需 2 票同意。
//
// 时长范围：1 小时至 7 天。永久封禁仅站长可发起，且仅用于 ban。
// 永久封禁的 ban_until 存哨兵值，见 _lib/util.js 的 PERMANENT_BAN_UNTIL。

import { json, requireModerator, readJsonBody } from '../_lib/auth.js';
import { sendMessage } from '../_lib/messages.js';
import { logAction } from '../_lib/admin-log.js';
import { formatBeijingDate, PERMANENT_BAN_UNTIL, isPermanentBan } from '../_lib/util.js';

const MIN_DURATION_MS = 60 * 60 * 1000; // 1 小时
const MAX_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 天
const REQUIRED_VOTES = 2;

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireModerator(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const targetId = Number(body.targetId);
  const action = String(body.action || '').trim();
  const durationMs = Number(body.durationMs) || 0;
  const permanent = body.permanent === true;

  if (!Number.isFinite(targetId) || targetId <= 0 || targetId !== Math.floor(targetId)) {
    return json({ error: '目标用户 ID 不正确' }, 400);
  }
  if (['mute', 'ban', 'unmute', 'unban'].indexOf(action) === -1) {
    return json({ error: '不支持的操作' }, 400);
  }

  // 永久封禁仅站长可发起，且仅用于 ban
  if (permanent) {
    if (!user.is_owner) {
      return json({ error: '只有站长可以执行永久封禁' }, 403);
    }
    if (action !== 'ban') {
      return json({ error: '只有封禁操作可以设为永久' }, 400);
    }
  }

  if (action === 'mute') {
    if (durationMs < MIN_DURATION_MS || durationMs > MAX_DURATION_MS) {
      return json({ error: '时长需在 1 小时到 7 天之间' }, 400);
    }
  }
  if (action === 'ban' && !permanent) {
    if (durationMs < MIN_DURATION_MS || durationMs > MAX_DURATION_MS) {
      return json({ error: '时长需在 1 小时到 7 天之间' }, 400);
    }
  }

  const target = await env.DB.prepare(
    'SELECT id, username, is_owner, mute_until, ban_until FROM users WHERE id = ?',
  )
    .bind(targetId)
    .first();
  if (!target) return json({ error: '用户不存在' }, 404);
  if (target.is_owner) return json({ error: '不能对站长使用此功能' }, 403);
  if (target.id === user.id) return json({ error: '不能对自己使用此功能' }, 400);

  const now = Date.now();
  const tMute = Number(target.mute_until) || 0;
  const tBan = Number(target.ban_until) || 0;

  if (action === 'mute' && tMute > now) return json({ error: '该用户当前已被禁言' }, 409);
  if (action === 'ban' && tBan > now) return json({ error: '该用户当前已被封禁' }, 409);
  if (action === 'unmute' && tMute <= now) return json({ error: '该用户当前未被禁言' }, 400);
  if (action === 'unban' && tBan <= now) return json({ error: '该用户当前未被封禁' }, 400);

  // 站长直接执行
  if (user.is_owner) {
    const result = await applyPunishment(context, env, targetId, action, durationMs, permanent);

    await logAction(env, user, {
      action: logActionForPunish(action, permanent),
      targetType: 'user',
      targetId: String(targetId),
      targetName: target.username,
      details: { durationMs: permanent ? null : durationMs, permanent: permanent },
    });

    return json({
      success: true,
      applied: true,
      action: action,
      muteUntil: result.muteUntil,
      banUntil: result.banUntil,
      permanent: isPermanentBan(result.banUntil),
    });
  }

  // 管理员投票。撞唯一键时 changes 为 0，说明该管理员已投票。
  let inserted = null;
  try {
    inserted = await env.DB.prepare(
      'INSERT OR IGNORE INTO punishment_votes (target_id, action, voter_id, voted_at) VALUES (?, ?, ?, ?)',
    )
      .bind(targetId, action, user.id, now)
      .run();
  } catch (e) {
    return json({ error: '记录投票失败：' + e.message }, 500);
  }

  if (!inserted.meta || inserted.meta.changes === 0) {
    return json(
      {
        error: '你已经投过票了',
        voteCount: 0,
        required: REQUIRED_VOTES,
      },
      400,
    );
  }

  const cntRow = await env.DB.prepare(
    'SELECT COUNT(*) AS c FROM punishment_votes WHERE target_id = ? AND action = ?',
  )
    .bind(targetId, action)
    .first();
  const voteCount = cntRow ? cntRow.c : 0;

  if (voteCount >= REQUIRED_VOTES) {
    const result = await applyPunishment(context, env, targetId, action, durationMs, false);

    await logAction(env, user, {
      action: logActionForPunish(action, false),
      targetType: 'user',
      targetId: String(targetId),
      targetName: target.username,
      details: {
        durationMs: durationMs,
        permanent: false,
        voteCount: voteCount,
      },
    });

    return json({
      success: true,
      applied: true,
      action: action,
      muteUntil: result.muteUntil,
      banUntil: result.banUntil,
      permanent: false,
    });
  }

  return json({
    success: true,
    applied: false,
    voteCount: voteCount,
    required: REQUIRED_VOTES,
    message: '已记录你的同意，还需 ' + (REQUIRED_VOTES - voteCount) + ' 位管理员同意',
  });
}

async function applyPunishment(context, env, targetId, action, durationMs, permanent) {
  const now = Date.now();
  let until = 0;
  let isPerm = false;

  if (action === 'mute') {
    until = now + durationMs;
    await env.DB.prepare('UPDATE users SET mute_until = ? WHERE id = ?')
      .bind(until, targetId)
      .run();
  } else if (action === 'ban') {
    if (permanent) {
      until = PERMANENT_BAN_UNTIL;
      isPerm = true;
    } else {
      until = now + durationMs;
    }
    await env.DB.prepare('UPDATE users SET ban_until = ? WHERE id = ?').bind(until, targetId).run();
  } else if (action === 'unmute') {
    await env.DB.prepare('UPDATE users SET mute_until = 0 WHERE id = ?').bind(targetId).run();
  } else if (action === 'unban') {
    await env.DB.prepare('UPDATE users SET ban_until = 0 WHERE id = ?').bind(targetId).run();
  }

  // 清空该用户的全部投票
  await env.DB.prepare('DELETE FROM punishment_votes WHERE target_id = ?').bind(targetId).run();

  const row = await env.DB.prepare('SELECT mute_until, ban_until FROM users WHERE id = ?')
    .bind(targetId)
    .first();

  // 通知被处理用户。发送失败不影响主流程。
  try {
    let msg = '';
    if (action === 'mute') {
      msg =
        '你已被禁言。\n\n' +
        '解除时间：' +
        formatBeijingDate(until) +
        '\n\n' +
        '禁言期间你无法发表评论、上传图片、评分或编辑页面，但仍可浏览站点和修改个人设置。';
    } else if (action === 'ban' && isPerm) {
      msg =
        '你的账号已被永久封禁。\n\n' +
        '这意味着你的写操作权限已被无限期关闭，且不会自动解除。\n\n' +
        '如果你认为这是一次误判，可以通过邮箱 admin@facesworld.gn0.cc 向站长申诉。' +
        '在申诉得到回复之前，请不要尝试注册新账号——那会导致申诉被直接驳回。';
    } else if (action === 'ban') {
      msg =
        '你的账号已被封禁。\n\n' +
        '解除时间：' +
        formatBeijingDate(until) +
        '\n\n' +
        '封禁期间你无法执行任何写操作（评论、上传、编辑等），但仍可浏览站点。';
    } else if (action === 'unmute') {
      msg = '你的禁言已被解除。';
    } else if (action === 'unban') {
      msg = '你的封禁已被解除。';
    }

    if (msg) {
      context.waitUntil(sendMessage(env, targetId, msg, null));
    }
  } catch (e) {
    console.warn('[punish-user] 发送通知失败:', e.message);
  }

  // 记日志。actor 由调用方传入更合适，此处保留占位以兼容现有日志表结构。
  const actionMap = {
    mute: 'mute',
    ban: permanent ? 'ban_permanent' : 'ban',
    unmute: 'unmute',
    unban: 'unban',
  };
  await logAction(
    env,
    { id: 0, username: '(system)' },
    {
      action: actionMap[action] || action,
      targetType: 'user',
      targetId: String(targetId),
      details: { durationMs: permanent ? null : durationMs, permanent: isPerm },
    },
  );

  return {
    muteUntil: (row && row.mute_until) || 0,
    banUntil: (row && row.ban_until) || 0,
    permanent: isPerm,
  };
}

function logActionForPunish(action, permanent) {
  if (action === 'mute') return 'mute';
  if (action === 'unmute') return 'unmute';
  if (action === 'unban') return 'unban';
  if (action === 'ban') return permanent ? 'ban_permanent' : 'ban';
  return action;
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
