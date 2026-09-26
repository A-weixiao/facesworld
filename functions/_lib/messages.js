// ==============================================================
// functions/_lib/messages.js
// 站内消息工具 —— 读写都在这里
// 发送只能从服务端代码调用 sendMessage()，不暴露 HTTP 接口
// ==============================================================

function genId() {
  return 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
}

/**
 * 给某个用户发消息（仅限服务端调用）
 * @param env D1
 * @param userId 接收方
 * @param content 消息内容（纯文本）
 * @param from 发送方 { id, username } 或 null（系统消息）
 */
export async function sendMessage(env, userId, content, from) {
  if (!userId || !content) return null;
  var id = genId();
  var now = Date.now();
  var fromId = from && from.id != null ? from.id : null;
  var fromName = from && from.username ? from.username : null;

  try {
    await env.DB.prepare(
      'INSERT INTO user_messages (id, user_id, from_user_id, from_username, content, created_at, read_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, NULL)'
    ).bind(id, userId, fromId, fromName, String(content).slice(0, 2000), now).run();
    return id;
  } catch (e) {
    console.warn('[messages] sendMessage failed:', e.message);
    return null;
  }
}

export async function listMessages(env, userId, limit) {
  var n = Math.min(Math.max(limit || 100, 1), 500);
  const res = await env.DB.prepare(
    'SELECT id, from_user_id, from_username, content, created_at, read_at ' +
    'FROM user_messages WHERE user_id = ? ORDER BY created_at DESC LIMIT ?'
  ).bind(userId, n).all();
  return res.results || [];
}

export async function unreadCount(env, userId) {
  const row = await env.DB.prepare(
    'SELECT COUNT(*) AS c FROM user_messages WHERE user_id = ? AND read_at IS NULL'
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