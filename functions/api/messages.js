// ==============================================================
// functions/api/messages.js
// GET  /api/messages                 读自己的消息（仅接收方本人）
// POST /api/messages  { id }         标记单条已读
// POST /api/messages  { all: true }  标记全部已读
// 无发送接口
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { listMessages, unreadCount, markRead, markAllRead } from '../_lib/messages.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  try {
    const list = await listMessages(env, user.id, 200);
    const unread = await unreadCount(env, user.id);
    return json({ messages: list, unread: unread });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  try {
    if (body.all === true) {
      await markAllRead(env, user.id);
    } else if (body.id) {
      await markRead(env, user.id, String(body.id));
    } else {
      return json({ error: '缺少参数' }, 400);
    }
    const unread = await unreadCount(env, user.id);
    return json({ success: true, unread: unread });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}