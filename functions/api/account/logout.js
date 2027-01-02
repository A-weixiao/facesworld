// POST /api/account/logout
// 权限：需登录（未登录时静默成功）

import { getCookie, deleteSession, makeClearCookie } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';

export async function onRequest(context) {
  const { request, env } = context;
  const token = getCookie(request, 'sid');
  if (token) await deleteSession(env, token);
  return json({ success: true }, 200, { 'Set-Cookie': makeClearCookie('sid', env) });
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
