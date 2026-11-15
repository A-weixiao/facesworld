// POST /api/update-preferences
//   { tabSize?, notifyLike?, notifyReply?, notifyMention?, showFrame? }
// 权限：登录用户
//
// 仅更新请求体中出现的字段，未出现的字段保持不变。

import { json, requireLogin, readJsonBody } from '../_lib/auth.js';

const VALID_TAB_SIZES = [1, 2, 3, 4, 5, 6, 8, 10, 12];

export async function onRequestPost(context) {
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
