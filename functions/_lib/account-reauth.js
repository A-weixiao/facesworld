import { getCookie, hashPassword } from './auth.js';
import { parseCreatedAt } from './email-penalty.js';

export const ACCOUNT_REAUTH_WINDOW_MS = 10 * 60 * 1000;

export async function verifyAccountReauthentication(request, env, userId, passwordValue) {
  const password = typeof passwordValue === 'string' ? passwordValue : '';
  if (password) {
    if (password.length > 100) {
      return { ok: false, error: '当前密码错误' };
    }

    const user = await env.DB.prepare(
      'SELECT password_hash, password_salt FROM users WHERE id = ?',
    )
      .bind(userId)
      .first();
    if (!user) return { ok: false, error: '用户不存在' };

    const passwordHash = await hashPassword(password, user.password_salt);
    if (passwordHash !== user.password_hash) {
      return { ok: false, error: '当前密码错误' };
    }
    return { ok: true };
  }

  const token = getCookie(request, 'sid');
  if (token) {
    const session = await env.DB.prepare(
      'SELECT created_at FROM sessions WHERE token = ? AND user_id = ?',
    )
      .bind(token, userId)
      .first();
    const createdAt = parseCreatedAt(session && session.created_at);
    const age = Date.now() - createdAt;
    if (createdAt && age >= 0 && age <= ACCOUNT_REAUTH_WINDOW_MS) {
      return { ok: true };
    }
  }

  return {
    ok: false,
    error: '身份验证已过期，请输入当前密码或使用 GitHub 重新验证',
  };
}
