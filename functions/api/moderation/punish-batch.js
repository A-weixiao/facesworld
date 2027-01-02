// POST /api/moderation/punish-batch
//   { targetIds: [id,...], altId?, ignore? }
// 权限：管理员 / 站长
//
// 用于处理"同人多号"这类小号关联封禁：一次封一批，可选地把对应线索
// （alt_accounts 的一行）标记为已处理。
//
// 投票规则的例外与边界：
//   · 站长直接执行
//   · 管理员封普通用户直接执行（批量封小号的语义就是一次处理一撮，
//     逐目标投票会让功能没法用）
//   · 但**管理员不能单方面封另一个管理员**：punish-user.js 对同一动作
//     要求 2 票（REQUIRED_VOTES），而本端点原先只挡 is_owner 和自己 ——
//     管理员 A 一个请求就能把管理员 B 封 7 天，双人合谋机制被整条绕过。
//     这里对管理员目标复用 punishment_votes 的计票。

import { requireModerator } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { sendMessage } from '../../_lib/messages.js';
import { logAction } from '../../_lib/admin-log.js';

const REQUIRED_VOTES = 2;
const BAN_DAYS = 7;

export async function onRequest(context) {
  const { request, env } = context;
  const r = await requireModerator(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const { targetIds, altId, ignore } = b.body || {};

  try {
    // 如果是忽略线索
    if (ignore && altId) {
      await env.DB.prepare("UPDATE alt_accounts SET status = 'resolved' WHERE id = ?")
        .bind(altId)
        .run();
      return json({ success: true });
    }

    // 如果是双封
    if (!Array.isArray(targetIds) || targetIds.length === 0)
      return json({ error: '缺少目标' }, 400);

    // 目标校验。
    //
    // 原版直接 UPDATE users SET ban_until，没有任何检查——管理员可以封站长、
    // 封自己、对不存在的 id 写脏数据。punish-user.js 里那套保护
    // （不能封站长 / 不能封自己 / 双票制）在这里被整条绕过。
    //
    // 这里补上三道：
    //   1. 不能对站长动手（否则管理员一封就能接管全站）
    //   2. 不能对自己动手（自伤且会锁死自己）
    //   3. 封另一个管理员需要双票（见下方 adminTargets 分支）
    const ids = [];
    for (const raw of targetIds) {
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0 || n !== Math.floor(n)) {
        return json({ error: '目标用户 ID 不正确：' + String(raw) }, 400);
      }
      if (ids.indexOf(n) === -1) ids.push(n);
    }

    const placeholders = ids.map(() => '?').join(',');
    const targets = await env.DB.prepare(
      'SELECT id, username, is_owner, is_admin FROM users WHERE id IN (' + placeholders + ')',
    )
      .bind(...ids)
      .all();

    const rows = targets.results || [];
    const blocked = [];
    const adminTargets = [];

    for (const t of rows) {
      if (t.is_owner) {
        blocked.push(t.username + '（站长）');
      } else if (t.id === user.id) {
        blocked.push(t.username + '（自己）');
      } else if (t.is_admin && !user.is_owner) {
        adminTargets.push(t);
      }
    }

    if (blocked.length) {
      return json({ error: '不能封禁：' + blocked.join('、') }, 403);
    }

    // 管理员封管理员：改为记票，凑齐 REQUIRED_VOTES 才生效。
    // 站长操作则不受此限。
    const pending = [];
    const toBan = [];

    if (adminTargets.length) {
      const now = Date.now();
      for (const t of adminTargets) {
        const ins = await env.DB.prepare(
          'INSERT OR IGNORE INTO punishment_votes (target_id, action, voter_id, voted_at) VALUES (?, ?, ?, ?)',
        )
          .bind(t.id, 'ban', user.id, now)
          .run();

        const cntRow = await env.DB.prepare(
          'SELECT COUNT(*) AS c FROM punishment_votes WHERE target_id = ? AND action = ?',
        )
          .bind(t.id, 'ban')
          .first();
        const voteCount = cntRow ? cntRow.c : 0;

        if (voteCount >= REQUIRED_VOTES) {
          toBan.push(t);
        } else {
          pending.push({
            id: t.id,
            username: t.username,
            voteCount: voteCount,
            alreadyVoted: !!(ins.meta && ins.meta.changes === 0),
          });
        }
      }
    }

    for (const t of rows) {
      if (t.is_owner || t.id === user.id) continue;
      if (adminTargets.indexOf(t) !== -1) continue;
      toBan.push(t);
    }

    const until = Date.now() + BAN_DAYS * 24 * 60 * 60 * 1000;

    for (const t of toBan) {
      await env.DB.prepare('UPDATE users SET ban_until = ? WHERE id = ?').bind(until, t.id).run();
      // 生效后清空该目标的全部投票
      await env.DB.prepare('DELETE FROM punishment_votes WHERE target_id = ?').bind(t.id).run();
      context.waitUntil(
        sendMessage(env, t.id, '你的账号因涉嫌关联小号违规操作，已被封禁 7 天。', null),
      );
    }

    if (altId) {
      await env.DB.prepare("UPDATE alt_accounts SET status = 'resolved' WHERE id = ?")
        .bind(altId)
        .run();
    }

    await logAction(env, user, {
      action: 'ban',
      targetType: 'user',
      targetId: toBan
        .map(function (t) {
          return t.id;
        })
        .join(','),
      details: {
        reason: '小号关联双封',
        days: BAN_DAYS,
        pendingAdminIds: pending.map(function (t) {
          return t.id;
        }),
      },
    });

    return json({
      success: true,
      banned: toBan.map(function (t) {
        return t.id;
      }),
      // 管理员目标需要第二票时在这里回报，前端可据此提示"还需 1 位管理员同意"
      pending: pending,
      required: REQUIRED_VOTES,
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
