// 账号管理路径清单（禁言 / 封禁 / 只读态都放行）
//
// 这些路径不改动任何公开内容，只涉及账号自己的事（登录、注册、改密码、
// 绑邮箱、注销、消息已读）。把它们一起挡掉会让站点变成「只能看不能进」。
//
// ── 为什么单独成文件 ──────────────────────────────────────────
//
// 原来这份清单只在 functions/api/_middleware.js 里。12cdd67 给 API 中间件
// 加了「只读态放行 ACCOUNT_PATHS」，但**根中间件跑在 API 中间件之前**，
// 它对所有非 GET 请求一律 403 —— 登录 / 注册 / 发验证码的 POST 根本走不到
// API 中间件，于是主站开着、登录注册却全被挡（线上表现：点注册没反应）。
//
// 两个中间件都要用同一份清单，放 _lib 才不会再次漂移。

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
  '/api/oauth/github/start': 1,
  '/api/oauth/github/callback': 1,
  // 注意：/api/account/update-profile 不在此列。
  // 它同时承载「简介 / 简介 CSS」与「头像」两类修改，前者是公开内容。
  // 该端点内部按封禁状态细分处理：封禁时只允许改头像，拒绝改简介。
};

export { ACCOUNT_PATHS };
