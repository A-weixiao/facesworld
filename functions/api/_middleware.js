// ==============================================================
// functions/api/_middleware.js
// 在 /api/* 请求前统一拦截被禁言/封禁的用户（只拦写操作）
// ==============================================================

import { json, getUserFromRequest } from '../_lib/auth.js';

// 这些路径即使被禁言/封禁也放行
const ALLOWED_PATHS = {
  '/api/login': 1,
  '/api/register': 1,
  '/api/logout': 1,
  '/api/bootstrap': 1,
  '/api/delete-account': 1
};

export async function onRequest(context) {
  const { request, env, next } = context;

  // 只读请求放行
  if (request.method === 'GET' ||
      request.method === 'HEAD' ||
      request.method === 'OPTIONS') {
    return next();
  }

  const url = new URL(request.url);
  if (ALLOWED_PATHS[url.pathname]) {
    return next();
  }

  const user = await getUserFromRequest(request, env);

  if (user) {
    if (user.banned) {
      return json({ error: '你的账号已被封禁，暂时无法执行此操作' }, 403);
    }
    if (user.muted) {
      return json({ error: '你已被禁言，暂时无法执行此操作' }, 403);
    }
  }

  return next();
}