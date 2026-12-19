// /api/* 写操作前统一拦截被禁言 / 封禁用户（GET / HEAD / OPTIONS 放行）
// 职责：CSRF 同源校验 + 禁言 / 封禁拦截。业务逻辑不在此处理。

import { json, getUserFromRequest } from '../_lib/auth.js';
import { emailPenaltyStage, isAllowedByStage } from '../_lib/email-penalty.js';
// 子站清单现在有单一来源（_lib/sites.js），不再在这里重复一份。
import { SUB_SITES } from '../_lib/sites.js';
import {
  maintenanceGate,
  withBypassCookie,
  isReadOnlyBecauseAdminMaintenance,
  readOnlyResponse,
} from '../_lib/maintenance.js';

// 禁言与封禁的边界
//
// 禁言指禁止发表与修改内容，并非冻结账号。用户被禁言时，仍应能够
// 修改自身密码、处理站内消息、表达轻量态度（评分与点赞）。否则
// "禁言七日"实际上等同于"账号被锁七日"。
//
// 路径分为三组：
//
//   ACCOUNT_PATHS   禁言和封禁均放行。原则是不改动公开内容，仅涉及
//                   账号管理，例如修改密码、修改偏好、标记消息已读、
//                   注销账号。
//
//   MUTE_ONLY_PATHS 仅禁言期间放行，封禁期间拦截。原则是"表态"而非
//                   "发言"，例如评分、点赞、举报。
//
//   其余路径         禁言和封禁均拦截。
//
// 关于封禁用户可注销的取舍：
//
//   风险：封禁期间注销将立即清除账号数据，惩罚随之作废。
//
//   权衡：封禁本身存在时间上限（最长七日），而"被惩罚即不得离开"对
//   用户不公平，也容易被滥用为扣留账号。若未来需要更严格，可在
//   delete-account 中检查 ban_until > now 后予以拒绝。
const ACCOUNT_PATHS = {
  '/api/account/login': 1,
  '/api/account/login-email': 1,
  '/api/account/register': 1,
  '/api/account/logout': 1,
  '/api/account/bootstrap': 1,
  '/api/account/delete-account': 1,
  '/api/account/change-password': 1,
  '/api/account/change-username': 1,
  '/api/account/update-preferences': 1,
  '/api/messages': 1,
  // 绑定邮箱 + 取验证码：未绑定邮箱的惩罚必须留出自救通道
  '/api/account/bind-email': 1,
  '/api/account/user-emails': 1,
  '/api/account/send-email-code': 1,
  // 注意：/api/account/update-profile 不在此列。
  // 它同时承载「简介 / 简介 CSS」与「头像」两类修改，前者是公开内容。
  // 该端点内部按封禁状态细分处理：封禁时只允许改头像，拒绝改简介。
};

const MUTE_ONLY_PATHS = {
  '/api/page/ratings': 1,
  '/api/forum/like': 1,
  '/api/moderation/report-comment': 1,
};

// 同源校验（仅对写操作生效）
//
// 基础域名硬编码为生产环境；自定义域名通过环境变量 ALLOWED_ORIGINS
// 追加，格式为逗号分隔的完整 origin，例如：
//   "https://a.com,https://b.com"
// 合法来源列表。用于 CSRF 同源校验。
//
// 来源：
//   env.BASE_DOMAIN     主域名。自动派生出主站与所有子站的 origin
//   env.ALLOWED_ORIGINS 额外合法的 origin，逗号分隔
//
// Cloudflare Pages 预览域名的正则匹配在下方 onRequest 中处理，
// 不依赖本列表。
function getAllowedOrigins(env) {
  const list = [];

  if (env && env.ALLOWED_ORIGINS) {
    env.ALLOWED_ORIGINS.split(',').forEach(function (o) {
      const trimmed = o.trim();
      if (trimmed) list.push(trimmed);
    });
  }

  const base = (env && env.BASE_DOMAIN) || 'facesworld.gn0.cc';
  list.push('https://' + base);
  list.push('https://sandbox.' + base);
  list.push('https://download.' + base);
  list.push('https://admin.' + base);
  list.push('https://other.' + base);

  return list;
}

// 子站清单从 _lib/sites.js 引入（见顶部 import），不再在这里重复一份。
// 两边漂移的后果：子站上的 /api/* 会被当成主站而放行。

/**
 * 当前请求所属站点。与根中间件 detectSite 的判定规则一致。
 *
 * 'unknown'（认识 baseDomain 但前缀没登记）按主站处理 —— 它最终会 404，
 * 此时跟着主站开关走最直观。
 *
 * 返回 `{ siteType, sitePrefix }`。维护开关按站点分档后，光知道"是子站"
 * 不够了 —— 拆成每站一档以后要能说出是哪一个，否则没法只开沙盒站。
 */
function siteTypeOf(context) {
  const env = context.env;
  const host = new URL(context.request.url).hostname;
  const baseDomain = (env && env.BASE_DOMAIN) || 'facesworld.gn0.cc';

  if (host === baseDomain) return { siteType: 'main', sitePrefix: null };

  if (host.endsWith('.' + baseDomain)) {
    const prefix = host.replace('.' + baseDomain, '');
    return Object.prototype.hasOwnProperty.call(SUB_SITES, prefix)
      ? { siteType: 'sub', sitePrefix: prefix }
      : { siteType: 'unknown', sitePrefix: null };
  }

  if (host.endsWith('.pages.dev') || host === 'localhost' || host.startsWith('127.0.0.1')) {
    return { siteType: 'main', sitePrefix: null };
  }

  return { siteType: 'unknown', sitePrefix: null };
}

export async function onRequest(context) {
  const { request, env, next } = context;

  // 全站维护：API 一律回 JSON 503。
  //
  // 必须在读写判断之前 —— 维护期间连 GET 也不该从站点取数据，否则脚本
  // 会看到"页面 503 但接口正常"这种自相矛盾的状态，编辑器也照样能保存。
  //
  // 走 JSON 而不是 HTML：调用方都按 JSON 解析错误信息，给一段 HTML 过去
  // 只会显示"JSON 解析失败"，用户看不懂在维护。
  //
  // 按站点分档后这里要传 siteType。根中间件已经在最前面挡过一次；能走到
  // 本文件的 /api/* 请求，说明根中间件认为该站点可以服务（主站已解除或
  // 带了 bypass）。这里再判一次是为了保住"API 中间件自身也安全"这条：
  // 将来若有人改动根中间件的顺序，这一层不会跟着漏。
  //
  // siteType 的算法必须与根中间件 detectSite 一致（主站 / 已登记子站 /
  // 其它按主站）。拆成每站一档后还要把前缀传下去，否则没法只放沙盒站。
  const { siteType, sitePrefix } = siteTypeOf(context);

  const gate = maintenanceGate(context, true, siteType, sitePrefix);
  // API 走的是 maintenanceJson()，同步返回；await 一下对两者都成立
  if (gate && gate.response) return await gate.response;
  if (gate && gate.bypassed) {
    const resp = await next();
    return withBypassCookie(resp, request, env);
  }

  if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') {
    return next();
  }

  // ==========================================================
  // 主站只读态（审核台维护中、主站已解除）
  // ==========================================================
  //
  // 与根中间件里 0.5 那一段是同一条件，这里再判一次的理由同上面维护门：
  // 让 API 中间件自身就是安全的，不依赖根中间件的顺序。
  //
  // 位置很关键：必须在 GET/HEAD 早退**之后** —— 只挡写操作，读接口
  // （bootstrap、/api/page、/api/forum、搜索）要照常工作，否则主站页面
  // 会退化成空壳，比维护还糟。
  //
  // 也必须在 Origin 校验之前：此刻其它写操作都关了，先报"只读"比先报
  // "跨站请求被拒绝"更贴近真相。
  //
  // ⚠️ 账号管理路径（ACCOUNT_PATHS）必须放行。
  //
  // 登录、注册、改密码、绑邮箱、注销这些操作不改动任何公开内容，
  // 只是用户管理自己的账号。把它们一起挡掉会让整站变成"只能看不能进" ——
  // 而且主站一旦开放但登录不通，用户连评论、评分、个人主页都进不去。
  //
  // 这条判定放在这里而不是复用下面 ACCOUNT_PATHS 的整段逻辑，是因为
  // 下面的分支还带有"禁言/封禁放行"的语义，两者目的不同，混在一起
  // 以后改一处会误伤另一处。
  if (isReadOnlyBecauseAdminMaintenance(env, siteType)) {
    if (!ACCOUNT_PATHS[new URL(request.url).pathname]) {
      return readOnlyResponse(context, true);
    }
  }

  // 写操作校验 Origin。无 Origin 头的请求（curl、服务端到服务端）放行，
  // 因为它们不受浏览器 CSRF 影响。
  const origin = request.headers.get('Origin');
  if (origin) {
    const allowedOrigins = getAllowedOrigins(env);
    let allowed = false;
    for (let i = 0; i < allowedOrigins.length; i++) {
      if (origin === allowedOrigins[i]) {
        allowed = true;
        break;
      }
    }
    // 预览部署兼容：<hash>.facesworld.pages.dev 与 <branch>.facesworld.pages.dev
    // 必须严格是 facesworld.pages.dev 的子域，不得为
    // facesworld-xxx.pages.dev（该形态可被任意人注册）。
    if (!allowed && /^https:\/\/[a-z0-9-]+\.facesworld\.pages\.dev$/.test(origin)) {
      allowed = true;
    }
    if (!allowed) {
      return json({ error: '跨站请求被拒绝' }, 403);
    }
  }

  const url = new URL(request.url);

  // 账号管理类路径：禁言和封禁均放行
  if (ACCOUNT_PATHS[url.pathname]) {
    return next();
  }

  const user = await getUserFromRequest(request, env);

  if (user) {
    if (user.banned) {
      return json({ error: '你的账号已被封禁，暂时无法执行此操作' }, 403);
    }
    // 禁言仅拦截"发表 / 修改内容"的路径；"表态"类路径（评分、点赞、
    // 举报）由 MUTE_ONLY_PATHS 放行。
    if (user.muted && !MUTE_ONLY_PATHS[url.pathname]) {
      return json({ error: '你已被禁言，暂时无法执行此操作' }, 403);
    }

    // 未绑定邮箱的梯度惩罚。已封禁/已禁言账号不叠加（上面已拦截，
    // emailPenaltyStage 内部也会跳过），避免提示语互相覆盖。
    const penalty = emailPenaltyStage(user);
    if (penalty.stage > 0 && !isAllowedByStage(url.pathname, penalty.stage, request.method)) {
      return json(
        {
          error: penalty.message,
          emailPenaltyStage: penalty.stage,
          needBindEmail: true,
        },
        403,
      );
    }
  }

  return next();
}
