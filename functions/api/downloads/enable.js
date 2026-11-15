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
