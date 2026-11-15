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
