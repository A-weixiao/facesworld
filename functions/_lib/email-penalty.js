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
  '/api/account/bind-email': 1,
  '/api/account/user-emails': 1,
  '/api/account/send-email-code': 1,
  '/api/account/login': 1,
  '/api/account/login-email': 1,
  '/api/account/logout': 1,
  '/api/account/register': 1,
  '/api/account/bootstrap': 1,
  '/api/account/delete-account': 1,
  '/api/account/change-password': 1,
  '/api/account/change-username': 1,
  '/api/account/update-preferences': 1,
  '/api/account/update-profile': 1,
  '/api/messages': 1,
  '/api/meta/roles': 1,
  '/api/profile/users-list': 1,
  '/api/meta/themes': 1,
  '/api/page': 1,
  '/api/page/content': 1, // 只读获取在 GET，POST 由 stage 判断
};

// 第 1 阶段（>7 天）拦截的"发言"类操作。
//
// 原先这里是一个 `return true` 的空操作——注释写着"第 1 阶段只禁发言类"，
// 但没有任何一张表去定义"发言"是什么，于是整级惩罚形同虚设：
// 承诺的"7 天禁发言"从来没有生效过，account.js 里的提示文案与实际
// 行为完全不符。
//
// 现在显式列出"发言"这一类：
//   · 发帖 / 评论 / 回复 / 删评论      /api/forum
//   · 上传图片（附图属于发言的一部分）  /api/forum/upload-image
//   · 提交审核（把作品推进发布流程）    /api/review/submit
//
// 注意 /api/forum 同时承载 GET（读评论）与 POST/DELETE（写评论）。
// 该路径的读写区分在下面的 isAllowedByStage 里单独处理——与
// /api/page/content 同理，第 3 阶段也不该让人连评论都看不到。
const SPEECH_KEYS = {
  '/api/forum': 1,
  '/api/forum/upload-image': 1,
  '/api/review/submit': 1,
};

// 第 2 阶段（>30 天）额外拦截的内容操作
const CONTENT_KEYS = {
  '/api/page/content': 1,
  '/api/page/edit-copy': 1,
  '/api/draft': 1,
  '/api/draft/content': 1,
  '/api/draft/rename': 1,
  '/api/page/ratings': 1,
  '/api/forum/like': 1,
  '/api/moderation/report-comment': 1,
};

/**
 * 把 users.created_at 解析成毫秒时间戳。
 *
 * 历史数据里两种格式并存：
 *   · 数字（毫秒）—— 当前 register.js 与 user_emails/sessions 的写法
 *   · ISO 字符串   —— 早期 register.js 存的 new Date().toISOString()
 *
 * 解析不出来返回 0，调用方据此判定"不知道注册时间"而跳过惩罚。
 */
export function parseCreatedAt(v) {
  if (v == null || v === '') return 0;

  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : 0;

  const s = String(v).trim();
  if (!s) return 0;

  // 纯数字字符串按毫秒处理（D1 有时会把 INTEGER 读成字符串）
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  const t = Date.parse(s);
  return Number.isFinite(t) && t > 0 ? t : 0;
}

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

  // created_at 可能是毫秒数，也可能是 ISO 字符串。
  //
  // 历史数据两种都有：早期 register.js 存的是 new Date().toISOString()，
  // 现已改成 Date.now()。如果这里只认 Number()，ISO 那批会得到 NaN → 0 →
  // 直接判 stage 0，梯度惩罚对它们永远不生效。
  //
  // 两种都兼容：数字直接用，字符串走 Date.parse。
  const created = parseCreatedAt(user.created_at);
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
        '你的账号注册已超过 7 天但未绑定邮箱，现已暂停发言功能（发帖、评论、上传图片、提交审核）。' +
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
 *   /api/page/content 的 GET 只读、POST 写入）。
 */
export function isAllowedByStage(pathname, stage, method) {
  if (stage <= 0) return true;

  const upper = String(method || 'POST').toUpperCase();

  // page-content 的读写语义不同：GET 是读页面正文，任何阶段都该放行，
  // 否则第 3 阶段用户连网页都看不了（前端会用这个接口渲染内容）。
  if (pathname === '/api/page/content') {
    if (upper === 'GET' || upper === 'HEAD') return true;
    return stage < 2;
  }

  // /api/forum 同理：GET 是读评论（页面能否正常显示评论取决于它），
  // 只有 POST / DELETE 属于"发言"。注意 api/_middleware.js 本身对
  // GET/HEAD/OPTIONS 直接放行，这里的判断是给直调本函数的地方兜底。
  if (pathname === '/api/forum') {
    if (upper === 'GET' || upper === 'HEAD') return true;
  }

  // 自救与账号管理通道永远放行
  if (ALWAYS_ALLOWED[pathname]) return true;

  if (stage === 1) {
    // 第 1 阶段只禁"发言"（发帖 / 评论 / 上传图片 / 提交审核），
    // 其余写操作（编辑页面、创建草稿等）仍允许。
    //
    // 原实现这里是 `return true`：注释许诺禁发言，代码一行都没禁。
    return !SPEECH_KEYS[pathname];
  }

  if (stage === 2) {
    // 第 2 阶段 = 第 1 阶段的禁发言 + 禁内容操作。
    //
    // 原实现只查 CONTENT_KEYS，而那张表里没有 /api/forum ——
    // 于是"30 天禁内容"时评论照样能发，比第 1 阶段还宽松。
    return !SPEECH_KEYS[pathname] && !CONTENT_KEYS[pathname];
  }

  // 第 3 阶段：只允许 ALWAYS_ALLOWED 里的路径
  return false;
}
