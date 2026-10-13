// /api/* 写操作前统一拦截被禁言/封禁用户（GET / HEAD / OPTIONS 放行）

import { json, getUserFromRequest } from '../_lib/auth.js';

// ============================================================
// 禁言 / 封禁期间的路径白名单，分两组：
//
//   ACCOUNT_PATHS    —— 禁言和封禁都放行
//                       原则：不改动公开内容，只是账号管理
//                       例如：改密码、改偏好、标记消息已读、注销
//
//   MUTE_ONLY_PATHS  —— 仅禁言期间放行，封禁期间不放行
//                       原则：属于"表态"而不属于"说话"
//                       例如：评分、点赞、举报
//                       封禁比禁言更严，连表态也不允许
//
// 禁言的定义是"禁止发表 / 修改内容"，不是"冻结账号"。
// 用户被禁言时，仍然要能保护自己的账号（改密码）、处理自己的消息、
// 表达轻量态度（评分点赞）。否则"禁言 7 天"就变成了"账号被锁 7 天"。
//
// 关于"封禁用户也能注销"的取舍：
//   风险：封禁期间注销，账号数据立即清除，惩罚随之作废。
//   权衡：封禁本来就有时间上限（最长 7 天），而"被惩罚就不能离开"
//        对用户不公平，也容易被滥用为"扣账号"。
//        若未来需要更严，可在 delete-account 里检查 ban_until > now 时拒绝。
// ============================================================
const ACCOUNT_PATHS = {
  '/api/login': 1,
  '/api/register': 1,
  '/api/logout': 1,
  '/api/bootstrap': 1,
  '/api/delete-account': 1,
  '/api/change-password': 1,
  '/api/update-preferences': 1,
  '/api/messages': 1
};

const MUTE_ONLY_PATHS = {
  '/api/page-ratings': 1,
  '/api/forum-like': 1,
  '/api/report-comment': 1
};

// 同源校验（仅对写操作生效）
// 基础域名硬编码 production，自定义域名走 env.ALLOWED_ORIGINS 环境变量
// 环境变量格式：逗号分隔的完整 origin，如 "https://a.com,https://b.com"
const BASE_ORIGINS = [
  'https://facesworld.pages.dev',
  'https://facesworld.gn0.cc',
  'https://sandbox.facesworld.gn0.cc'
];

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

  // 账号管理类路径：禁言和封禁都放行
  if (ACCOUNT_PATHS[url.pathname]) {
    return next();
  }

  const user = await getUserFromRequest(request, env);

  if (user) {
    if (user.banned) {
      return json({ error: '你的账号已被封禁，暂时无法执行此操作' }, 403);
    }
    // 禁言：只拦"发表 / 修改内容"的路径
    // "表态"类路径（评分、点赞、举报）走 MUTE_ONLY_PATHS 放行
    if (user.muted && !MUTE_ONLY_PATHS[url.pathname]) {
      return json({ error: '你已被禁言，暂时无法执行此操作' }, 403);
    }
  }

  return next();
}