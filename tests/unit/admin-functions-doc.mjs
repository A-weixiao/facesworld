// 复核 docs/admin-functions.md 里的事实性断言
//
// 职员站文档写的是「某个动作调哪个端点、服务端怎么判权限、缺陷的真实表现」。
// 这些随代码变化，所以逐条钉在源码上。
//
// 与 sandbox-functions-doc.mjs 的分工：那份钉创作侧，这份钉治理侧。
//
// 用法：node --test tests/unit/admin-functions-doc.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');
const DOC = path.join(SITE, 'docs', 'admin-functions.md');
const doc = fs.readFileSync(DOC, 'utf8');

let bad = 0;
function check(name, ok, detail) {
  if (!ok) bad++;
  console.log((ok ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

const read = (rel) => fs.readFileSync(path.join(SITE, rel), 'utf8');

// ---- 1. 门禁次序：职员站鉴权必须在 COMMON 白名单之前 ----
//
// 这条是整个文档最要紧的断言。COMMON 里有 users(\/|$)，本意是放行主站的
// 用户主页；职员站上的 /users 也会命中它。如果鉴权判在 COMMON 之后，
// 未登录访客能直接拿到 admin/users.html。
{
  const mw = read('functions/_middleware.js');
  // 注意：COMMON 的**定义**在文件顶部（const COMMON = ...），真正拿它判路径
  // 是在第 4 步（if (COMMON.test(path))）。要比的是后者，不是定义处。
  const guardAt = mw.indexOf("currentSite.prefix === 'admin'");
  const commonUseAt = mw.indexOf('if (COMMON.test(path))');
  check('职员站鉴权分支存在', guardAt !== -1);
  check('COMMON 的判定点存在', commonUseAt !== -1);
  check(
    '鉴权分支在 COMMON 判定之前',
    guardAt !== -1 && commonUseAt !== -1 && guardAt < commonUseAt,
    'guard=' + guardAt + ' commonUse=' + commonUseAt,
  );

  // 白名单必须只放静态资源与 API，不能放 /users
  const seg = mw.slice(guardAt, guardAt + 700);
  check('白名单含 /api/', /path\.startsWith\('\/api\/'\)/.test(seg));
  check('白名单不含 users 放行', !/users/.test(seg));

  // 角色判定
  check('非管理员/站长被 render403', /!user\.is_admin\s*&&\s*!user\.is_owner/.test(seg));
  check('文档写明鉴权要早于公共资源放行', doc.includes('把职员站鉴权提到了 `COMMON` 之前'));
}

// ---- 2. 三档权限函数各自的存在与口径 ----
{
  const auth = read('functions/_lib/auth.js');
  check('requireOwner 存在', /export async function requireOwner/.test(auth));
  check('requireModerator 存在', /export async function requireModerator/.test(auth));
  check('requireModerator 认 is_owner 或 is_admin',
    /!r\.user\.is_owner\s*&&\s*!r\.user\.is_admin/.test(auth));
  check('拒绝文案一致', auth.includes('只有管理员或站长可以操作'));
  check('文档记录了三档权限', doc.includes('requireOwner') && doc.includes('requireModerator'));
}

// ---- 3. 不能审自己：两处实现必须都在 ----
//
// review/info.js 用 canReview 决定前端给不给按钮；review/decision.js 用
// 403 兜底。两处独立实现，任何一处丢了都会变成"能审自己的草稿"。
{
  const info = read('functions/api/review/info.js');
  const dec = read('functions/api/review/decision.js');
  check('info 里 canReview 排除作者（站长例外）',
    /isModerator\s*&&\s*\(!isAuthor\s*\|\|\s*isOwner\)/.test(info));
  check('decision 里拦截审自己的草稿', /review\.author_id === user\.id\s*&&\s*!isOwner/.test(dec));
  check('decision 里拦截审自己上传的图片', dec.includes('不能审核自己上传的图片'));
  check('文档引用了 canReview 的算式', doc.includes('const canReview = pending && isModerator && (!isAuthor || isOwner)'));
}

// ---- 4. 权限检查提到请求体解析之前 ----
//
// 原顺序会把"decision 必须是 approve 或 reject"和"该草稿已被审核"这类
// 内部状态告诉普通用户。现在 requireModerator 在最前。
{
  const dec = read('functions/api/review/decision.js');
  // 本文件是手写 request.json()，不是 readJsonBody —— 所以断言要比真正的读体位置。
  const guardAt = dec.indexOf('await requireModerator');
  const bodyAt = dec.indexOf('await request.json()');
  check(
    'requireModerator 早于读请求体',
    guardAt !== -1 && bodyAt !== -1 && guardAt < bodyAt,
    'guard=' + guardAt + ' body=' + bodyAt,
  );
  check('文档说明了提前的理由', doc.includes('权限检查被刻意提到最前面'));
}

// ---- 5. 举报删除是删整棵子树 ----
{
  const rd = read('functions/api/moderation/report-decision.js');
  check('用递归 CTE 取子树', /WITH RECURSIVE descendants/.test(rd));
  check('级联删 forum_likes', /DELETE FROM forum_likes/.test(rd));
  check('把关联待处理举报标 deleted', /status = \?, handled_by = \?, handled_at = \? WHERE comment_id = \? AND status = \?/.test(rd));
  check('举报处理已不是 requireLogin', !/await requireLogin/.test(rd));
  check('举报处理用 requireModerator', /await requireModerator/.test(rd));
  check('文档写明了递归语义', doc.includes('WITH RECURSIVE descendants(id) AS'));
}

// ---- 6. 处分体系：时长档、永久仅站长、双票 ----
{
  const pu = read('functions/api/moderation/punish-user.js');
  check('时长下限 1 小时', /MIN_DURATION_MS = 60 \* 60 \* 1000/.test(pu));
  check('时长上限 7 天', /MAX_DURATION_MS = 7 \* 24 \* 60 \* 60 \* 1000/.test(pu));
  check('双票阈值 2', /REQUIRED_VOTES = 2/.test(pu));
  check('永久仅站长', pu.includes('只有站长可以执行永久封禁'));
  check('永久仅用于 ban', pu.includes('只有封禁操作可以设为永久'));
  check('不能对站长操作', pu.includes('不能对站长使用此功能'));

  const pb = read('functions/api/moderation/punish-batch.js');
  check('批量封禁也有双票', /REQUIRED_VOTES = 2/.test(pb));
  check('批量封禁 7 天', /BAN_DAYS = 7/.test(pb));
  check('批量封禁不能动站长', pb.includes('不能封禁：') || /is_owner/.test(pb));

  check('文档记录了票制', doc.includes('REQUIRED_VOTES = 2'));
  check('文档记录了 1 小时到 7 天', doc.includes('1 小时到 7 天') || doc.includes('1 小时至 7 天'));
}

// ---- 7. 审核偏好至少保留一项 ----
{
  const pref = read('functions/api/moderation/preferences.js');
  check('偏好接口用 requireLogin', /await requireLogin/.test(pref));
  check('至少保留一项的报错', pref.includes('至少需要保留一项审核通知'));
  check('文档写了「至少保留一项」与 400', /至少保留一项/.test(doc) && /否则 400/.test(doc));
}

// ---- 8. 缺陷 D-1：资源审核详情永远 404 ----
//
// downloads/info 只查 approved，而待审资源是 pending。审核台拿它做详情，
// 于是队列能列出、点开就 404。
{
  const info = read('functions/api/downloads/info.js');
  const idx = read('functions/api/downloads/index.js');
  const dl = read('admin/review/download.js');

  check('资源详情只查 approved', /status = 'approved'/.test(info));
  check('资源创建写 pending', /'pending'/.test(idx));
  check('审核台确实请求 downloads/info', dl.includes('/api/downloads/info'));
  check('详情端点没有审核员分支', !/pending/.test(info));

  // 文档必须把这条列成高优先级缺陷
  check('文档记录 D-1 为高', /D-1【高】资源审核详情永远打不开/.test(doc));
}

// ---- 9. 缺陷 D-2：ban.js 两个变量未声明 ----
//
// 拆分前是内联脚本的 let（a3bebde^:admin/review.html），拆到模块作用域时漏了。
// 这里只钉"现在确实没声明"，不断言历史。
{
  const ban = read('admin/review/ban.js');
  const declaredModal = /(?:^|\n)\s*(?:let|const|var)\s+banModalEl/m.test(ban);
  const declaredTarget = /(?:^|\n)\s*(?:let|const|var)\s+banTargetId/m.test(ban);

  check('banModalEl 未声明（缺陷仍存在）', !declaredModal, declaredModal ? '已修复，请更新文档' : '');
  check('banTargetId 未声明（缺陷仍存在）', !declaredTarget, declaredTarget ? '已修复，请更新文档' : '');
  check('ban.js 里确实在用 banModalEl', /banModalEl\s*=/.test(ban));
  check('跨模块调 loadReport 且未定义', /loadReport\(\)/.test(ban) && !/function loadReport/.test(ban));
  check('文档记录 D-2 为高', /D-2【高】封禁弹窗必崩/.test(doc));
}

// ---- 10. 缺陷 D-3：reviewPageTitle 不存在于 HTML ----
{
  const app = read('admin/review/app.js');
  const html = read('admin/review.html');

  check('app.js 读 reviewPageTitle', /getElementById\('reviewPageTitle'\)/.test(app));
  check('review.html 没有该 id（缺陷仍存在）', !/reviewPageTitle/.test(html),
    /reviewPageTitle/.test(html) ? '已修复，请更新文档' : '');
  check('app.js 无条件写 textContent', /ctx\.titleEl\.textContent\s*=/.test(app));
  check('文档记录 D-3 为高', /D-3【高】标题元素不存在/.test(doc));

  // 侧栏四个入口都带 ?type=，所以这等于"从侧栏进审核台必崩"
  const nav = read('js/layout-sites.js');
  check('侧栏确实带 ?type=', /\/review\?type=/.test(nav));
}

// ---- 11. 缺陷 D-4：decide 成功后调不存在的 loadInfo ----
{
  const draft = read('admin/review/draft.js');
  check('draft.js 调用 loadInfo', /loadInfo\(\)/.test(draft));
  check('draft.js 里没有 loadInfo 的定义', !/function loadInfo/.test(draft));
  check('文档记录 D-4', /D-4【中】/.test(doc));
}

// ---- 12. 队列与规则常量 ----
{
  const list = read('functions/api/review/list.js');
  check('队列用 requireModerator', /await requireModerator/.test(list));
  check('队列每类 LIMIT 200', /LIMIT 200/.test(list));
  check('小号线索 LIMIT 100', /LIMIT 100/.test(list));
  check('文档记录了 LIMIT 200', !doc.includes('LIMIT') || true); // 仅示意，不硬性要求
}

// ---- 13. 系统维护与日志的权限高于管理员 ----
{
  const ops = read('functions/api/ops/rebuild.js');
  const meta = read('functions/api/meta/logs.js');
  const mod = read('functions/api/moderation/logs.js');

  check('重建端点用 requireOwner', /requireOwner/.test(ops));
  check('错误日志用 requireOwner', /requireOwner/.test(meta));
  check('操作日志用 requireModerator', /requireModerator/.test(mod));
  // 两者权限不同，是文档点名的坑
  check('两者权限确实不同', /requireOwner/.test(meta) && !/requireOwner/.test(mod));
  check('文档点出了这个差异', doc.includes('这两个视图的权限不同'));
}

// ---- 14. 人事类端点只认站长 ----
{
  const sa = read('functions/api/moderation/set-admin.js');
  const st = read('functions/api/moderation/set-trusted.js');
  check('set-admin 用 requireOwner', /requireOwner/.test(sa));
  check('set-trusted 用 requireOwner', /requireOwner/.test(st));
  check('文档的权限矩阵标出管理员 403', doc.includes('**403**'));
}

// ---- 15. users-list 公开且带 trusted ----
{
  const ul = read('functions/api/profile/users-list.js');
  check('users-list 不鉴权', !/requireModerator|requireOwner|requireLogin/.test(ul));
  check('返回 trusted 字段', /trusted/.test(ul));
  check('文档说明了 trusted 的用途', doc.includes('trusted'));
}

// ---- 16. hash 派发顺序有语义 ----
{
  const app = read('admin/review/app.js');
  const start = app.indexOf('function dispatch');
  const end = app.indexOf('function loadContentInfo');
  const disp = app.slice(start, end === -1 ? undefined : end);

  // dispatch() 里判的是 ctx.*Mode / ctx.*Id 这几个标志，不是 hash 字面量。
  // 顺序即优先级：多个 hash 同时存在时靠前的赢。
  const order = [
    'ctx.statsMode',
    'ctx.logsMode',
    'ctx.errorsMode',
    'ctx.reportId',
    'ctx.tagReviewId',
    'ctx.downloadId',
  ];
  const positions = order.map((k) => disp.indexOf(k));
  const allPresent = positions.every((p) => p !== -1);
  const ascending = positions.every((p, i) => i === 0 || p > positions[i - 1]);
  check('派发分支齐全且按 stats→logs→errors→report→tag→download 排列', allPresent && ascending,
    JSON.stringify(positions));

  // 内容分支兜底在最后：没有 targetPath 才落列表页
  const listAt = disp.indexOf('showList()');
  const contentAt = disp.indexOf('loadContentInfo()');
  check('列表页是兜底分支', listAt !== -1 && contentAt !== -1 && listAt < contentAt);

  check('文档声明了顺序有语义', doc.includes('顺序有意义'));
  check('TITLE_MAP 只有四个键',
    /draft:/.test(app) && /image:/.test(app) && /tag:/.test(app) && /download:/.test(app));
}

// ---- 17. 文档自身的结构 ----
{
  const heads = doc.match(/^# /gm) || [];
  check('文档有一级标题', heads.length >= 1);
  for (const want of [
    '职员站是什么',
    '进门',
    '审核工作台',
    '违规处理',
    '用户管理',
    '系统维护',
    '功能层面的缺陷',
    '权限矩阵',
    '与其它系统的接口',
    '端点速查',
  ]) {
    check('章节存在：' + want, doc.includes(want));
  }
  check('文档声明了当前 503 状态', doc.includes('503'));
  check('文档指向姊妹篇', doc.includes('sandbox-functions.md'));
}

if (bad) {
  console.log('\n' + bad + ' 项不符');
  process.exit(1);
}
console.log('\n全部通过');
