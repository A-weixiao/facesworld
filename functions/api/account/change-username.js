// POST /api/account/change-username  { newUsername, password }
// 权限：登录用户
// 限流：按用户，24 小时内 2 次
//
// 仅更新 users 表。前端渲染时一律以 authorId 查询 D1 获取当前用户名，
// pages / drafts / forum_comments 中的 author 字段降级为历史快照，
// 不参与显示判断。

import { requireLogin, hashPassword, validateUsername } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { checkRateLimit } from '../../_lib/ratelimit.js';

export async function onRequest(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const rl = await checkRateLimit(env, 'chuname:' + user.id, 24 * 60 * 60 * 1000, 2, context);
  if (!rl.ok) {
    return json({ error: '改用户名过于频繁，24 小时内最多 2 次' }, 429);
  }

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const newUsername = (body.newUsername || '').trim();
  const password = body.password || '';

  if (!newUsername) return json({ error: '请填写新用户名' }, 400);
  if (!password) return json({ error: '请输入密码' }, 400);
  if (newUsername === user.username) {
    return json({ error: '新用户名和当前用户名相同' }, 400);
  }

  // 校验新用户名格式：长度 3-20，仅含字母、数字、下划线，且非纯数字。
  // 旧密码仅做哈希比对，不走 validatePassword。原因：已有用户的旧密码
  // 不需要满足当前新密码规则；否则规则变更后老用户将永远无法改名。
  const uErr = validateUsername(newUsername);
  if (uErr) return json({ error: uErr }, 400);

  try {
    const row = await env.DB.prepare('SELECT password_hash, password_salt FROM users WHERE id = ?')
      .bind(user.id)
      .first();
    if (!row) return json({ error: '用户不存在' }, 404);

    const hash = await hashPassword(password, row.password_salt);
    if (hash !== row.password_hash) {
      return json({ error: '密码错误' }, 401);
    }

    // 用户名唯一性按小写比较，理由同 register.js：
    // `alice` 改成 `Alice` 后旧名会立刻空出，任何人可抢注；而
    // forum_comments.author / admin_logs.actor_name 存的是用户名快照，
    // 历史归属就此错乱。大小写不同但视觉相同的两个账号还能用来冒充。
    //
    // 并发下的最终防线是数据库索引 idx_users_username_lower
    // （建索引语句与冲突排查 SQL 见 register.js 的注释）。
    const taken = await env.DB.prepare('SELECT id FROM users WHERE LOWER(username) = ? AND id != ?')
      .bind(newUsername.toLowerCase(), user.id)
      .first();
    if (taken) return json({ error: '新用户名已被占用' }, 409);

    await env.DB.prepare('UPDATE users SET username = ? WHERE id = ?')
      .bind(newUsername, user.id)
      .run();

    return json({
      success: true,
      username: newUsername,
      message: '改名成功。',
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
