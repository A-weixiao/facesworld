// 用户邮箱存储层。
//
// 支持两种数据形态，运行时自动选择：
//   A. user_emails 表（推荐，支持多邮箱）
//   B. users.email 单字段（旧结构，仅一个邮箱）
//
// 为什么做兼容：D1 的表结构无法从代码里创建，只能手动执行 SQL。
// 在 schema-user-emails.sql 执行之前，代码必须还能正常工作，否则
// 一上线就会把所有邮箱登录/绑定功能打挂。
//
// 表存在性用一次探针查询判定，结果在同一请求内缓存（WeakMap，
// 以 DB 对象为 key）。

const PROBE_CACHE = new WeakMap();

// 判定 user_emails 是否存在。失败时按"不存在"处理，走旧逻辑。
//
// 缓存说明：以 env.DB 为 key 的 WeakMap。同一个请求内多次调用只探一次。
// 不用模块级布尔值——那样一旦某次探测失败（比如冷启动时 D1 抖动），
// 整个 isolate 生命周期内都会错误地走旧结构。
async function hasEmailTable(env) {
  if (PROBE_CACHE.has(env.DB)) return PROBE_CACHE.get(env.DB);

  const promise = (async function () {
    try {
      await env.DB.prepare('SELECT 1 FROM user_emails LIMIT 1').first();
      return true;
    } catch (e) {
      // 只有明确的"表不存在"才判为没有；其它错误（网络、超时）也按
      // 没有处理——回退到 users.email 至少不会让绑定功能整个挂掉。
      return false;
    }
  })();

  PROBE_CACHE.set(env.DB, promise);
  return promise;
}

function normalize(email) {
  return String(email || '')
    .trim()
    .toLowerCase();
}

/**
 * 列出某个用户的全部邮箱。
 * @returns {Promise<Array<{email: string, isPrimary: boolean, createdAt: number}>>}
 */
export async function listUserEmails(env, userId) {
  const has = await hasEmailTable(env);

  if (!has) {
    const row = await env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first();
    const email = normalize(row && row.email);
    return email ? [{ email: email, isPrimary: true, createdAt: 0 }] : [];
  }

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

/**
 * 按邮箱反查账号 id。用于邮箱验证码登录。
 * @returns {Promise<number|null>}
 */
export async function findUserIdByEmail(env, email) {
  const e = normalize(email);
  if (!e) return null;

  const has = await hasEmailTable(env);

  if (has) {
    const row = await env.DB.prepare('SELECT user_id FROM user_emails WHERE email = ?')
      .bind(e)
      .first();
    if (row) return row.user_id;
    // 表存在但没查到：回退查 users.email，兼容尚未迁移的数据
  }

  const legacy = await env.DB.prepare('SELECT id FROM users WHERE LOWER(TRIM(email)) = ?')
    .bind(e)
    .first();
  return legacy ? legacy.id : null;
}

/**
 * 邮箱是否已被任意账号占用。
 * @param {number} [exceptUserId] 允许命中的账号（用于"已绑定到我自己"的场景）
 */
export async function isEmailTaken(env, email, exceptUserId) {
  const e = normalize(email);
  if (!e) return false;

  const has = await hasEmailTable(env);

  if (has) {
    const row = await env.DB.prepare('SELECT user_id FROM user_emails WHERE email = ?')
      .bind(e)
      .first();
    if (row) {
      return exceptUserId == null || row.user_id !== exceptUserId;
    }
  }

  const legacy = await env.DB.prepare('SELECT id FROM users WHERE LOWER(TRIM(email)) = ?')
    .bind(e)
    .first();
  if (legacy) {
    return exceptUserId == null || legacy.id !== exceptUserId;
  }

  return false;
}

/**
 * 给用户添加一个邮箱。
 * 表存在时写入 user_emails；否则回退写 users.email（仅当原先为空）。
 * @returns {Promise<{ok: boolean, reason?: string}>}
 */
export async function addUserEmail(env, userId, email) {
  const e = normalize(email);
  if (!e) return { ok: false, reason: '邮箱为空' };

  const has = await hasEmailTable(env);

  if (!has) {
    // 旧结构：users.email 只能存一个，已有值就不覆盖
    const row = await env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first();
    if (row && normalize(row.email)) {
      return { ok: false, reason: '当前账号已绑定邮箱（旧结构仅支持一个）' };
    }
    const upd = await env.DB.prepare(
      'UPDATE users SET email = ? WHERE id = ? AND (email IS NULL OR TRIM(email) = ?)',
    )
      .bind(e, userId, '')
      .run();
    const changes = (upd.meta && upd.meta.changes) || 0;
    return changes > 0 ? { ok: true } : { ok: false, reason: '写入失败' };
  }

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
 * 删除用户的某个邮箱。
 * @returns {Promise<{ok: boolean, reason?: string}>}
 */
export async function removeUserEmail(env, userId, email) {
  const e = normalize(email);
  if (!e) return { ok: false, reason: '邮箱为空' };

  const has = await hasEmailTable(env);

  if (!has) {
    const upd = await env.DB.prepare(
      'UPDATE users SET email = NULL WHERE id = ? AND LOWER(TRIM(email)) = ?',
    )
      .bind(userId, e)
      .run();
    return (upd.meta && upd.meta.changes) > 0 ? { ok: true } : { ok: false, reason: '邮箱不存在' };
  }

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
