// 站内消息工具。发送只能服务端调 sendMessage()，不暴露 HTTP 接口

function genId() {
  return 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
}

// from 传 { id, username } 或 null（系统消息）
export async function sendMessage(env, userId, content, from, silent) {
  if (!userId || !content) return null;
  const id = genId();
  const now = Date.now();
  const fromId = from && from.id != null ? from.id : null;
  const fromName = from && from.username ? from.username : null;
  const silentFlag = silent ? 1 : 0;

  try {
    await env.DB.prepare(
      'INSERT INTO user_messages (id, user_id, from_user_id, from_username, content, created_at, read_at, silent) ' +
      'VALUES (?, ?, ?, ?, ?, ?, NULL, ?)'
    ).bind(id, userId, fromId, fromName, String(content).slice(0, 2000), now, silentFlag).run();
    return id;
  } catch (e) {
    console.warn('[messages] sendMessage failed:', e.message);
    return null;
  }
}

export async function listMessages(env, userId, limit) {
  const n = Math.min(Math.max(limit || 100, 1), 500);
  const res = await env.DB.prepare(
    'SELECT id, from_user_id, from_username, content, created_at, read_at, silent ' +
    'FROM user_messages WHERE user_id = ? ORDER BY created_at DESC LIMIT ?'
  ).bind(userId, n).all();
  return res.results || [];
}

export async function unreadCount(env, userId) {
  // 静音消息（silent = 1）虽然存在，但不计入未读数 —— 用户关闭了对应类型的红点
  const row = await env.DB.prepare(
    'SELECT COUNT(*) AS c FROM user_messages ' +
    'WHERE user_id = ? AND read_at IS NULL AND (silent IS NULL OR silent = 0)'
  ).bind(userId).first();
  return row ? row.c : 0;
}

export async function markRead(env, userId, messageId) {
  await env.DB.prepare(
    'UPDATE user_messages SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL'
  ).bind(Date.now(), messageId, userId).run();
}

export async function markAllRead(env, userId) {
  await env.DB.prepare(
    'UPDATE user_messages SET read_at = ? WHERE user_id = ? AND read_at IS NULL'
  ).bind(Date.now(), userId).run();
}