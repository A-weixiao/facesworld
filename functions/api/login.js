import {
  json, makeSetCookie, hashPassword, createSession, SESSION_DAYS
} from '../_lib/auth.js';
import { checkRateLimit, getClientIP } from '../_lib/ratelimit.js';

// 用户不存在时用的假盐，用来消除时间差（防用户名枚举）
const DUMMY_SALT = '00000000000000000000000000000000';  // 32 hex = 16 bytes

export async function onRequestPost(context) {
  const { request, env } = context;

  // content-length 预检
  var cl = request.headers.get('content-length');
  if (cl && parseInt(cl, 10) > 100 * 1024) {
    return json({ error: '请求过大' }, 413);
  }

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const username = (body.username || '').trim();
  const password = body.password || '';

  //  防御性：和 register 一致，限制 username 长度
  if (username.length > 50) {
    return json({ error: '参数错误' }, 400);
  }

  if (!username || !password) {
    return json({ error: '请填写用户名和密码' }, 400);
  }

  const ip = getClientIP(request);

  //  两层限流：
  //    第一层按 IP —— 防止"换用户名绕过"（单 IP 遍历用户名字典）
  //    第二层按 IP+用户名 —— 防止"针对单个账号的爆破"
  //  NAT 后多人共享出口 IP，第一层阈值放宽到 30
  const rlIp = await checkRateLimit(
    env,
    'login-ip:' + ip,
    60 * 1000,
    30
  );
  if (!rlIp.ok) {
    return json({ error: '尝试次数过多，请 1 分钟后再试' }, 429);
  }

  const rlUser = await checkRateLimit(
    env,
    'login:' + ip + ':' + username,
    60 * 1000,
    3
  );
  if (!rlUser.ok) {
    return json({ error: '尝试次数过多，请 1 分钟后再试' }, 429);
  }

  const user = await env.DB.prepare(
    'SELECT id, username, password_hash, password_salt, ' +
    'bio, avatar_url, is_admin, is_owner, former_owner, created_at, tab_size ' +
    'FROM users WHERE username = ?'
  ).bind(username).first();

  //  用户不存在时也跑一次假 PBKDF2，消除时间差（防用户名枚举）

  if (!user) {
    try { await hashPassword(password, DUMMY_SALT); } catch (e) {}
    return json({ error: '用户名或密码错误' }, 401);
  }

  const hash = await hashPassword(password, user.password_salt);
  if (hash !== user.password_hash) {
    return json({ error: '用户名或密码错误' }, 401);
  }

  const token = await createSession(env, user.id);

  //  直接用第一次查询拿到的完整记录 —— 不再查第二次
  //  如果 full 为 null（注销竞态），返回 404 而不是 500
  if (!user) {
    return json({ error: '用户不存在' }, 404);
  }

  return json(
    {
      user: {
        id: user.id,
        username: user.username,
        bio: user.bio || '啥也木有',
        avatar_url: user.avatar_url,
        is_admin: !!user.is_admin,
        is_owner: !!user.is_owner,
        former_owner: !!user.former_owner,
        created_at: user.created_at,
        tab_size: user.tab_size || 2
      }
    },
    200,
    { 'Set-Cookie': makeSetCookie('sid', token, SESSION_DAYS * 24 * 3600) }
  );
}