// /api/* 写操作前统一拦截被禁言/封禁用户（GET / HEAD / OPTIONS 放行）

import { json, getUserFromRequest } from '../_lib/auth.js';

// 这些路径即使被禁言/封禁也放行：
//   login / register / logout — 登录状态本身要能操作
//   bootstrap                 — 被禁言后仍要能知道"我是谁"
//   delete-account            — 禁言/封禁不等于剥夺一切权利，用户仍能注销
//
// 关于"封禁用户也能注销"的取舍：
//   风险：封禁期间注销，账号数据立即清除，惩罚随之作废。
//   权衡：封禁本来就有时间上限（最长 7 天），而"被惩罚就不能离开"
//        对用户不公平，也容易被滥用为"扣账号"。
//        若未来需要更严，可在 delete-account 里检查 ban_until > now 时拒绝。
const ALLOWED_PATHS = {
  '/api/login': 1,
  '/api/register': 1,
  '/api/logout': 1,
  '/api/bootstrap': 1,
  '/api/delete-account': 1
};

// 同源校验（仅对写操作生效）
// 基础域名硬编码 production，自定义域名走 env.ALLOWED_ORIGINS 环境变量
// 环境变量格式：逗号分隔的完整 origin，如 "https://a.com,https://b.com"
const BASE_ORIGINS = ['https://facesworld.pages.dev'];

function getAllowedOrigins(env) {
  const list = BASE_ORIGINS.slice();
  if (env && env.ALLOWED_ORIGINS) {
    env.ALLOWED_ORIGINS.split(',').forEach(function(o) {
      const trimmed = o.trim();
      if (trimmed) list.push(trimmed);
    });
  }
  return list;
}

export async function onRequest(context) {
  const { request, env, next } = context;

  if (request.method === 'GET' ||
      request.method === 'HEAD' ||
      request.method === 'OPTIONS') {
    return next();
  }

  // 写操作校验 Origin
  // 没有 Origin 头的请求（curl、服务端到服务端）放行 —— 它们不受浏览器 CSRF 影响
  const origin = request.headers.get('Origin');
  if (origin) {
    const allowedOrigins = getAllowedOrigins(env);
    let allowed = false;
    for (let i = 0; i < allowedOrigins.length; i++) {
      if (origin === allowedOrigins[i]) { allowed = true; break; }
    }
    // 预览部署兼容：<hash>.facesworld.pages.dev / <branch>.facesworld.pages.dev
    // 必须是 facesworld.pages.dev 的子域，不能是 facesworld-xxx.pages.dev
    // （后者可被任意人注册）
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