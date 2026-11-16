// 未绑定邮箱的梯度惩罚
//
// 设计目标：注册后不强制立刻绑邮箱，但拖得越久限制越重，最终等同于
// 封禁。惩罚是"逐级"的，每个阶段给用户明确提示，且始终保留绑定入口。
//
// 阶段（自注册时间起算）：
//   ≤ 7 天    无限制。新用户本来就没邮箱习惯，先给缓冲。
//   > 7 天    禁发言（发帖、评论、提交审核、上传图片）。
//   > 30 天   再加：禁内容操作（编辑页面、创建草稿、评分、举报）。
//   > 90 天   等同封禁：所有写操作拒绝，仅保留账号管理（含绑定邮箱，
//             否则用户永远无法自救）。
//
// 为什么用注册时间而不是"首次提醒时间"：前者是确定的时间点，不需要
// 额外写库；后者需要在用户第一次被提示时落库，容易因并发写重复。
// 代价是老账号上线后直接进入惩罚阶段 —— 这是有意为之，符合"越拖越重"。
//
// 豁免：已绑定邮箱的账号、站长、以及已封禁/禁言账号（后两者由
// _middleware 原有逻辑处理，此处不重复加罚，避免提示语互相覆盖）。

// 各阶段的到期阈值（毫秒）
const DAY = 24 * 60 * 60 * 1000;
export const EMAIL_GRACE_MS = 7 * DAY;
export const EMAIL_RESTRICT_MS = 30 * DAY;
export const EMAIL_BLOCK_MS = 90 * DAY;

// 这些路径在任何阶段都放行：绑邮箱是自救通道，账号管理不能封死。
const ALWAYS_ALLOWED = {
  '/api/bind-email': 1,
  '/api/user-emails': 1,
  '/api/send-email-code': 1,
  '/api/login': 1,
  '/api/login-email': 1,
  '/api/logout': 1,
  '/api/register': 1,
  '/api/bootstrap': 1,
  '/api/delete-account': 1,
  '/api/change-password': 1,
  '/api/change-username': 1,
  '/api/update-preferences': 1,
  '/api/update-profile': 1,
  '/api/messages': 1,
  '/api/roles': 1,
  '/api/users-list': 1,
  '/api/themes-list': 1,
  '/api/pages': 1,
  '/api/page-content': 1, // 只读获取在 GET，POST 由 stage 判断
};

// 第 2 阶段（>30 天）额外拦截的内容操作
const CONTENT_KEYS = {
  '/api/page-content': 1,
  '/api/edit-copy': 1,
  '/api/drafts': 1,
  '/api/draft-content': 1,
  '/api/rename-draft': 1,
  '/api/submit-review': 1,
  '/api/page-ratings': 1,
  '/api/forum-like': 1,
  '/api/report-comment': 1,
  '/api/upload-forum-image': 1,
};

/**
 * 计算当前用户因未绑定邮箱受到的惩罚级别。
 * @returns {{stage: number, blocked: boolean, message: string|null}}
 *   stage 0 = 无限制，1 = 禁发言，2 = 禁内容操作，3 = 等同封禁
 */
export function emailPenaltyStage(user, now) {
  const ts = now || Date.now();

  // 已绑定邮箱 / 站长 / 本身已被封禁或禁言 → 不叠加本科目的惩罚
  if (!user || user.email) return { stage: 0, blocked: false, message: null };
  if (user.is_owner) return { stage: 0, blocked: false, message: null };
  if (user.banned || user.muted) return { stage: 0, blocked: false, message: null };

  const created = Number(user.created_at) || 0;
  if (!created) return { stage: 0, blocked: false, message: null };

  const age = ts - created;

  if (age > EMAIL_BLOCK_MS) {
    return {
      stage: 3,
      blocked: true,
      message:
        '你的账号注册已超过 90 天但未绑定邮箱，现已暂停内容操作。' +
        '请在个人主页的设置中绑定邮箱后恢复。',
    };
  }
  if (age > EMAIL_RESTRICT_MS) {
    return {
      stage: 2,
      blocked: false,
      message:
        '你的账号注册已超过 30 天但未绑定邮箱，现已暂停编辑与评分功能。' +
        '请尽快在个人主页的设置中绑定邮箱。',
    };
  }
  if (age > EMAIL_GRACE_MS) {
    return {
      stage: 1,
      blocked: false,
      message:
        '你的账号注册已超过 7 天但未绑定邮箱，现已暂停发言功能（发帖、评论、提交审核）。' +
        '请在个人主页的设置中绑定邮箱以恢复。',
    };
  }

  return { stage: 0, blocked: false, message: null };
}

/**
 * 判断某个写操作路径在当前惩罚级别下是否允许。
 * @param {string} pathname 请求路径
 * @param {number} stage emailPenaltyStage 返回的 stage
 * @param {string} [method] HTTP 方法。用于区分同路径的读写（如
 *   /api/page-content 的 GET 只读、POST 写入）。
 */
export function isAllowedByStage(pathname, stage, method) {
  if (stage <= 0) return true;

  const upper = String(method || 'POST').toUpperCase();

  // page-content 的读写语义不同：GET 是读页面正文，任何阶段都该放行，
  // 否则第 3 阶段用户连网页都看不了（前端会用这个接口渲染内容）。
  if (pathname === '/api/page-content') {
    if (upper === 'GET' || upper === 'HEAD') return true;
    return stage < 2;
  }

  // 自救与账号管理通道永远放行
  if (ALWAYS_ALLOWED[pathname]) return true;

  if (stage === 1) {
    // 第 1 阶段只禁"发言"类：其余写操作（如页面编辑）仍允许
    return true;
  }

  if (stage === 2) {
    // 第 2 阶段禁内容操作
    return !CONTENT_KEYS[pathname];
  }

  // 第 3 阶段：只允许 ALWAYS_ALLOWED 里的路径
  return false;
}
