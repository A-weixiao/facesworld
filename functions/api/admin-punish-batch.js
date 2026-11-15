import { json, requireModerator, readJsonBody } from '../_lib/auth.js';
import { sendMessage } from '../_lib/messages.js';
import { logAction } from '../_lib/admin-log.js';

export async function onRequestPost(context) {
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

// Pages 兼容入口。
//
// 背景：本站在当前部署形态下，只导出 onRequestPost 的路由不会被注册
// （实测 POST 返回 404）；导出 onRequest 的路由正常。
//
// 因此统一用 onRequest 承接，直接转发给 onRequestPost。这里刻意不做
// 方法判断：此前加过"非 POST 返回 405"的分支，但 context.request.method
// 在该运行时下未能稳定取到，导致所有写请求被误判成 405（全站写操作
// 不可用）。直接转发则不存在这个风险——GET 进入处理器后会因请求体为空
// 返回 400，没有任何副作用。
export async function onRequest(context) {
  return onRequestPost(context);
}
