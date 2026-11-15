// POST /api/update-preferences
//   { tabSize?, notifyLike?, notifyReply?, notifyMention?, showFrame? }
// 权限：登录用户
//
// 仅更新请求体中出现的字段，未出现的字段保持不变。

import { json, requireLogin, readJsonBody } from '../_lib/auth.js';

const VALID_TAB_SIZES = [1, 2, 3, 4, 5, 6, 8, 10, 12];

export async function onRequest(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const sets = [];
  const vals = [];

  if (body.tabSize !== undefined) {
    const tabSize = Number(body.tabSize);
    if (VALID_TAB_SIZES.indexOf(tabSize) === -1) {
      return json({ error: '无效的缩进值' }, 400);
    }
    sets.push('tab_size = ?');
    vals.push(tabSize);
  }

  if (body.notifyLike !== undefined) {
    sets.push('notify_like = ?');
    vals.push(body.notifyLike ? 1 : 0);
  }
  if (body.notifyReply !== undefined) {
    sets.push('notify_reply = ?');
    vals.push(body.notifyReply ? 1 : 0);
  }
  if (body.notifyMention !== undefined) {
    sets.push('notify_mention = ?');
    vals.push(body.notifyMention ? 1 : 0);
  }
  if (body.showFrame !== undefined) {
    sets.push('show_frame = ?');
    vals.push(body.showFrame ? 1 : 0);
  }

  if (!sets.length) {
    return json({ error: '没有要更新的内容' }, 400);
  }

  try {
    vals.push(user.id);
    await env.DB.prepare('UPDATE users SET ' + sets.join(', ') + ' WHERE id = ?')
      .bind(...vals)
      .run();

    return json({ success: true });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
