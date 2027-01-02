// POST /api/downloads/enable  { download_id, action: 'enable' | 'disable' }
// 记录用户启用了哪个站内插件。如果是启用，记录当时的版本。

import { requireLogin } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequest(context) {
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
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
