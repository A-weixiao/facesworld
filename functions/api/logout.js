// POST /api/logout
// 权限：需登录（未登录时静默成功）

import { json, getCookie, deleteSession, makeClearCookie } from '../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const token = getCookie(request, 'sid');
  if (token) await deleteSession(env, token);
  return json({ success: true }, 200, { 'Set-Cookie': makeClearCookie('sid', env) });
}

// Pages 部署兼容：只导出 onRequestPost 的路由在本站的构建形态下不会被
// 注册（实测 POST 返回 404），而导出 onRequest 的路由正常。此处补一个
// 方法感知的分发入口，避免把 GET 也错误地送进 POST 处理器。
export async function onRequest(context) {
  const method = context.request.method;
  if (method !== 'POST') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'POST', 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  return onRequestPost(context);
}
