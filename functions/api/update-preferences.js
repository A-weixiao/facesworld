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
