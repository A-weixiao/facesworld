// 站内消息工具
// 发送仅由服务端调用 sendMessage() 完成，不暴露 HTTP 接口
//
// 消息由 user_messages 表存储。silent 字段表示"静音"：仍然写入消息
// 列表，但未读计数不计入该条。用于用户关闭对应类型的红点提示。

function genId() {
  return 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
}

// from 传入 { id, username } 表示用户消息，传入 null 表示系统消息。
// silent 为 true 时不计入未读数。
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
        'VALUES (?, ?, ?, ?, ?, ?, NULL, ?)',
    )
      .bind(id, userId, fromId, fromName, String(content).slice(0, 2000), now, silentFlag)
      .run();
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
      'FROM user_messages WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
  )
    .bind(userId, n)
    .all();
  return res.results || [];
}

// 未读计数。静音消息（silent = 1）虽然存在，但不计入未读数——用户
// 已关闭对应类型的红点提示。
export async function unreadCount(env, userId) {
  const row = await env.DB.prepare(
    'SELECT COUNT(*) AS c FROM user_messages ' +
      'WHERE user_id = ? AND read_at IS NULL AND (silent IS NULL OR silent = 0)',
  )
    .bind(userId)
    .first();
  return row ? row.c : 0;
}

export async function markRead(env, userId, messageId) {
  await env.DB.prepare(
    'UPDATE user_messages SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL',
  )
    .bind(Date.now(), messageId, userId)
    .run();
}

export async function markAllRead(env, userId) {
  await env.DB.prepare('UPDATE user_messages SET read_at = ? WHERE user_id = ? AND read_at IS NULL')
    .bind(Date.now(), userId)
    .run();
}

// 根据偏好筛选活跃审核员
export async function getActiveReviewers(env, prefKey, excludeUserId, limit = 2) {
  // 查出所有管理员和站长，按活跃时间倒序
  const res = await env.DB.prepare(
    'SELECT id, username, review_prefs FROM users WHERE (is_admin = 1 OR is_owner = 1) AND id != ? ORDER BY last_active_at DESC',
  )
    .bind(excludeUserId)
    .all();

  const reviewers = [];
  for (const user of res.results || []) {
    let prefs = { draft: true, image: true, tag: true, download: true };
    if (user.review_prefs) {
      try {
        const parsed = JSON.parse(user.review_prefs);
        // 合并默认值，防止老数据缺字段
        prefs = Object.assign(prefs, parsed);
      } catch (e) {}
    }

    // 如果用户开启了此项审核通知
    if (prefs[prefKey] !== false) {
      reviewers.push(user);
      if (reviewers.length >= limit) break; // 达到数量限制就停
    }
  }

  // 兜底：如果因为所有人都关了此项，导致找不到人，强制返回站长（is_owner=1）
  if (reviewers.length === 0) {
    const owner = await env.DB.prepare(
      'SELECT id, username FROM users WHERE is_owner = 1 LIMIT 1',
    ).first();
    if (owner && owner.id !== excludeUserId) reviewers.push(owner);
  }

  return reviewers;
}
