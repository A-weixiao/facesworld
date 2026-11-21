import { json, requireModerator, readJsonBody } from '../_lib/auth.js';
import { sendMessage } from '../_lib/messages.js';
import { logAction } from '../_lib/admin-log.js';

export async function onRequest(context) {
  const { request, env } = context;
  const r = await requireModerator(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  const { targetIds, altId, ignore } = b.body;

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
    // 这里补上最低限度的两道：
    //   1. 不能对站长动手（否则管理员一封就能接管全站）
    //   2. 不能对自己动手（自伤且会锁死自己）
    //
    // 不做"双票制"：批量封禁的语义就是一次处理一撮小号，
    // 逐目标投票会让这个功能没法用。改为在日志里留全量记录。
    const placeholders = targetIds.map(() => '?').join(',');
    const targets = await env.DB.prepare(
      'SELECT id, username, is_owner FROM users WHERE id IN (' + placeholders + ')',
    )
      .bind(...targetIds)
      .all();

    const rows = targets.results || [];
    const blocked = [];

    for (const t of rows) {
      if (t.is_owner) {
        blocked.push(t.username + '（站长）');
      } else if (t.id === user.id) {
        blocked.push(t.username + '（自己）');
      }
    }

    if (blocked.length) {
      return json(
        { error: '不能封禁：' + blocked.join('、') },
        403,
      );
    }

    const now = Date.now();
    const until = now + 7 * 24 * 60 * 60 * 1000; // 默认 7 天

    for (const tid of targetIds) {
      await env.DB.prepare('UPDATE users SET ban_until = ? WHERE id = ?').bind(until, tid).run();
      context.waitUntil(
        sendMessage(env, tid, '你的账号因涉嫌关联小号违规操作，已被封禁 7 天。', null),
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
      targetId: targetIds.join(','),
      details: { reason: '小号关联双封', days: 7 },
    });

    return json({ success: true });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
