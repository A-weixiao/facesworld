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

// 同源校验 —— 只对写操作（POST / PUT / DELETE / PATCH）生效
//  允许的同源前缀（Pages 部署有多个域名：production / preview / 自定义域名）
const ALLOWED_ORIGINS = [
  'https://facesworld.pages.dev',
  // 如有自定义域名，加在这里，比如 'https://facesworld.example.com'
];

export async function onRequest(context) {
  const { request, env, next } = context;

  // 只读请求放行
  if (request.method === 'GET' ||
      request.method === 'HEAD' ||
      request.method === 'OPTIONS') {
    return next();
  }

  //  写操作：校验 Origin
  //    没有 Origin 头的请求（curl、服务端到服务端）也放行 —— 它们不受浏览器 CSRF 影响
  const origin = request.headers.get('Origin');
  if (origin) {
    var allowed = false;
    for (var i = 0; i < ALLOWED_ORIGINS.length; i++) {
      if (origin === ALLOWED_ORIGINS[i]) { allowed = true; break; }
    }
    // 本地开发/预览兼容：允许 *.pages.dev 但仅限 facesworld 前缀
    //  预览部署：<hash>.facesworld.pages.dev / <branch>.facesworld.pages.dev
    //    必须是 facesworld.pages.dev 的子域，不能是 facesworld-xxx.pages.dev
    //    （后者可被任意人注册）
    if (!allowed && /^https:\/\/[a-z0-9-]+\.facesworld\.pages\.dev$/.test(origin)) {
      allowed = true;
    }
    if (!allowed) {
      return json({ error: '跨站请求被拒绝' }, 403);
    }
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