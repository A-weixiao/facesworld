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
