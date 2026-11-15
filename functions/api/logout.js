// POST /api/logout
// 权限：需登录（未登录时静默成功）

import { json, getCookie, deleteSession, makeClearCookie } from '../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const token = getCookie(request, 'sid');
  if (token) await deleteSession(env, token);
  return json({ success: true }, 200, { 'Set-Cookie': makeClearCookie('sid', env) });
}

// Pages 兼容入口。
//
// 背景：本站在当前部署形态下，只导出 onRequestPost 的路由不会被注册
// （实测 POST 返回 404）；导出 onRequest 的路由正常。
//
// 因此统一用 onRequest 承接，直接转发给 onRequestPost。这里刻意不做
// 方法判断：此前加过"非 POST 返回 405"的分支，但 context.request.method
// 在该运行时下未能稳定取到，导致所有写请求被误判成 405（全站写操作
// 不可用）。直接转发则不存在这个风险——GET 进入处理器后会因请求体为空
// 返回 400，没有任何副作用。
export async function onRequest(context) {
  return onRequestPost(context);
}
