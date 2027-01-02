// GET  /api/messages                 读取自己的消息
// POST /api/messages  { id }         标记单条已读
// POST /api/messages  { all: true }  标记全部已读
// 权限：登录用户
//
// 无发送接口。发送由服务端 sendMessage() 内部调用完成。

import { requireLogin } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { listMessages, unreadCount, markRead, markAllRead } from '../../_lib/messages.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  try {
    // ?count=1 仅返回未读数，供账号区红点使用
    const url = new URL(request.url);
    if (url.searchParams.get('count') === '1') {
      const unread = await unreadCount(env, user.id);
      return json({ unread: unread });
    }

    const list = await listMessages(env, user.id, 200);
    const unread = await unreadCount(env, user.id);
    return json({ messages: list, unread: unread });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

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
    return json({ error: safeErrorText(e) }, 500);
  }
}
