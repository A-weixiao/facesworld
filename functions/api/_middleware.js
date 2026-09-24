// ==============================================================
// functions/api/_middleware.js
// 在 /api/* 请求前统一拦截被禁言/封禁的用户（只拦写操作）
// ==============================================================

import { json, getUserFromRequest } from '../_lib/auth.js';

// 这些路径即使被禁言/封禁也放行
//
//  · login / register / logout：登录状态本身必须能操作
//  · bootstrap：读取当前用户信息，被禁言后仍要能知道"我是谁"
//  · delete-account：被禁言是"暂时不能发言"，不是"剥夺一切权利"。
//    用户仍然能注销账号 —— 这是有意为之的产品决策。
//    注销后账号从 users 表移除，禁言/封禁随之消失。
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