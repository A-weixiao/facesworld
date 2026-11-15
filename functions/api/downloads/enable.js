// POST /api/downloads/enable  { download_id, action: 'enable' | 'disable' }
// 记录用户启用了哪个站内插件。如果是启用，记录当时的版本。

import { json, requireLogin, readJsonBody } from '../../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const dlId = String(body.download_id || '');
  const action = String(body.action || '');

  if (!dlId || ['enable', 'disable'].indexOf(action) === -1) {
    return json({ error: '参数错误' }, 400);
  }

  try {
    if (action === 'enable') {
      const dl = await env.DB.prepare(
        "SELECT version FROM downloads WHERE id = ? AND plugin_type = 'internal'",
      )
        .bind(dlId)
        .first();
      if (!dl) return json({ error: '资源不存在或不是站内插件' }, 404);

      await env.DB.prepare(
        'INSERT OR REPLACE INTO user_plugins (user_id, download_id, current_version, enabled_at) ' +
          'VALUES (?, ?, ?, ?)',
      )
        .bind(user.id, dlId, dl.version, Date.now())
        .run();
    } else {
      await env.DB.prepare('DELETE FROM user_plugins WHERE user_id = ? AND download_id = ?')
        .bind(user.id, dlId)
        .run();
    }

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
