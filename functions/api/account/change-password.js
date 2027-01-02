// POST /api/account/change-password  { oldPassword, newPassword }
// 权限：登录用户
// 限流：按用户，每小时 5 次

import { requireLogin, hashPassword, randomHex, validatePassword, getCookie } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { checkRateLimit } from '../../_lib/ratelimit.js';

export async function onRequest(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const rl = await checkRateLimit(env, 'chpwd:' + user.id, 60 * 60 * 1000, 5, context);
  if (!rl.ok) {
    return json({ error: '操作过于频繁，请 1 小时后再试' }, 429);
  }

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const oldPassword = body.oldPassword || '';
  const newPassword = body.newPassword || '';

  if (!oldPassword) return json({ error: '请输入当前密码' }, 400);
  if (!newPassword) return json({ error: '请输入新密码' }, 400);
  if (oldPassword === newPassword) {
    return json({ error: '新密码不能和旧密码相同' }, 400);
  }

  const pErr = validatePassword(newPassword, user.username);
  if (pErr) return json({ error: pErr }, 400);

  try {
    const row = await env.DB.prepare('SELECT password_hash, password_salt FROM users WHERE id = ?')
      .bind(user.id)
      .first();
    if (!row) return json({ error: '用户不存在' }, 404);

    const oldHash = await hashPassword(oldPassword, row.password_salt);
    if (oldHash !== row.password_hash) {
      return json({ error: '当前密码错误' }, 401);
    }

    // 每次修改密码均重新生成盐，避免新密码与旧密码共享同一盐
    const newSalt = randomHex(16);
    const newHash = await hashPassword(newPassword, newSalt);

    await env.DB.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?')
      .bind(newHash, newSalt, user.id)
      .run();

    // 改密后失效其它所有会话，只保留当前这一个。
    //
    // 原先这里只 UPDATE users —— 一个会话都不清，而 SESSION_DAYS 是 30 天。
    // 于是"账号被盗 → 改密码自救"在安全语义上是空操作：攻击者的 sid 还能
    // 继续用 30 天，甚至能再改一次密码把真正的号主踢出去。全站也没有
    // "退出所有设备"的入口。
    //
    // 保留当前会话（token != 当前 token）是必要的：否则用户改完密码自己
    // 立刻被登出，而前端并不会重新设置 cookie，体验上等于改密失败。
    const currentToken = getCookie(request, 'sid');
    try {
      if (currentToken) {
        await env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?')
          .bind(user.id, currentToken)
          .run();
      } else {
        await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id).run();
      }
    } catch (e) {
      // 会话清理失败不该让用户以为密码没改成功——密码确实已经改了。
      // 但要明确记日志：这种情况下旧会话仍然有效。
      console.error('[change-password] 清理旧会话失败:', e && e.message);
      return json({
        success: true,
        sessionsCleared: false,
        warning: '密码已修改，但清理其它登录设备失败，建议你手动退出其它设备后重新登录。',
      });
    }

    return json({ success: true, sessionsCleared: true });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
