// 用户邮箱存储层。
//
// 数据源：user_emails 表（一个账号可绑多个邮箱）。
// 历史背景：早期版本用 users.email 存单个邮箱，现已全部迁移到
// user_emails，代码里不再保留回退分支——两套结构同时维护极易出现
// "写进旧表、读走新表"的错位，且已确认迁移完成。
//
// 表结构见 schema-user-emails.sql。

/**
 * 列出某个用户的全部邮箱（主邮箱在前，其余按绑定时间升序）。
 * @returns {Promise<Array<{email: string, isPrimary: boolean, createdAt: number}>>}
 */
export async function listUserEmails(env, userId) {
  const res = await env.DB.prepare(
    'SELECT email, is_primary, created_at FROM user_emails WHERE user_id = ? ' +
      'ORDER BY is_primary DESC, created_at ASC',
  )
    .bind(userId)
    .all();

  return (res.results || []).map(function (r) {
    return {
      email: r.email,
      isPrimary: !!r.is_primary,
      createdAt: Number(r.created_at) || 0,
    };
  });
}

function normalize(email) {
  return String(email || '')
    .trim()
    .toLowerCase();
}

/**
 * 按邮箱反查账号 id。用于邮箱验证码登录。
 * @returns {Promise<number|null>}
 */
export async function findUserIdByEmail(env, email) {
  const e = normalize(email);
  if (!e) return null;

  const row = await env.DB.prepare('SELECT user_id FROM user_emails WHERE email = ?')
    .bind(e)
    .first();
  return row ? row.user_id : null;
}

/**
 * 邮箱是否已被任意账号占用。
 * @param {number} [exceptUserId] 允许命中的账号（用于"已绑定到我自己"的场景）
 */
export async function isEmailTaken(env, email, exceptUserId) {
  const e = normalize(email);
  if (!e) return false;

  const row = await env.DB.prepare('SELECT user_id FROM user_emails WHERE email = ?')
    .bind(e)
    .first();
  if (!row) return false;
  return exceptUserId == null || row.user_id !== exceptUserId;
}

/**
 * 给用户添加一个邮箱。第一个邮箱自动成为主邮箱。
 * @returns {Promise<{ok: boolean, reason?: string}>}
 */
export async function addUserEmail(env, userId, email) {
  const e = normalize(email);
  if (!e) return { ok: false, reason: '邮箱为空' };

  // 第一个邮箱标记为主邮箱
  const countRow = await env.DB.prepare('SELECT COUNT(*) AS c FROM user_emails WHERE user_id = ?')
    .bind(userId)
    .first();
  const isPrimary = ((countRow && countRow.c) || 0) === 0 ? 1 : 0;

  try {
    await env.DB.prepare(
      'INSERT INTO user_emails (user_id, email, is_primary, created_at) VALUES (?, ?, ?, ?)',
    )
      .bind(userId, e, isPrimary, Date.now())
      .run();
    return { ok: true };
  } catch (err) {
    // UNIQUE 冲突：邮箱已被占用
    const msg = String((err && err.message) || '');
    if (/UNIQUE|constraint/i.test(msg)) {
      return { ok: false, reason: '该邮箱已被其他账号绑定' };
    }
    return { ok: false, reason: '写入失败，请重试' };
  }
}

/**
 * 删除用户的某个邮箱。至少保留一个，删主邮箱时自动提升下一个。
 * @returns {Promise<{ok: boolean, reason?: string}>}
 */
export async function removeUserEmail(env, userId, email) {
  const e = normalize(email);
  if (!e) return { ok: false, reason: '邮箱为空' };

  const list = await listUserEmails(env, userId);
  // 不允许删掉最后一个邮箱，否则账号会失去登录手段
  if (list.length <= 1) {
    return { ok: false, reason: '至少需要保留一个邮箱' };
  }

  const upd = await env.DB.prepare('DELETE FROM user_emails WHERE user_id = ? AND email = ?')
    .bind(userId, e)
    .run();

  if ((upd.meta && upd.meta.changes) > 0) {
    // 删掉的是主邮箱时，把剩下的第一个提为主邮箱
    const rest = await listUserEmails(env, userId);
    const needPrimary = rest.length > 0 && !rest.some((x) => x.isPrimary);
    if (needPrimary) {
      await env.DB.prepare('UPDATE user_emails SET is_primary = 1 WHERE user_id = ? AND email = ?')
        .bind(userId, rest[0].email)
        .run();
    }
    return { ok: true };
  }
  return { ok: false, reason: '邮箱不存在' };
}

/** 掩码：a***@example.com */
export function maskEmail(email) {
  const e = normalize(email);
  if (!e || e.indexOf('@') < 0) return '';
  const parts = e.split('@');
  const name = parts[0];
  const domain = parts[1];
  if (name.length <= 1) return '*@' + domain;
  return name[0] + '***@' + domain;
}
