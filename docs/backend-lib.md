# 后端 _lib 模块说明

> `functions/_lib/` 下 26 个文件。以 `_` 开头的目录不参与 Pages 路由，
> 只作为共享模块被 `functions/api/**` 与中间件引用。
>
> 每个文件写：**它负责什么**、**谁在用**、**失败时的行为**。
> 文末列出本轮修掉的缺陷。

## 依赖方向

`_lib` 是叶子层，不反向依赖 `api/` 或中间件。`npm run test:build` 会断言
这一点（`_lib 内没有反向依赖上层模块`）。

```
api/**  中间件
   ↓
_lib/     ← 只依赖平台能力（D1 / fetch / crypto）
```

---

## admin-log.js — 61 行

**职责**：写管理员操作日志。

**谁在用**：几乎所有 `api/` 里的管理类端点（审核、封禁、改名、删除）。

**失败行为**：不抛异常，只 `console.warn`。日志写不进去不能阻断主流程。

**细节**：`details` 字段截断到 2000 字符；`targetName` 截断到 200。

**注意**：`if (!actor || !actor.id) return` —— `id` 为 `0` 也会被拦（falsy）。
实际中用户 id 从 1 起，不影响；但如果将来引入 `id: 0` 的系统账号，
这里会静默不记日志。

---

## auth.js — 275 行

**职责**：账号系统的全部公共件。Cookie 读写、PBKDF2 哈希、会话管理、
请求级用户缓存、四种端点样板（`requireLogin` / `requireOwner` /
`requireModerator` / `readJsonBody`）。

**谁在用**：所有需要鉴权的端点。

**关键设计**：

| 件 | 说明 |
|---|---|
| `getCookie` | 解码失败按"没有这个 cookie"处理，不让坏 cookie 变成全站 500 |
| `getUserFromRequest` | 用 `WeakMap` 按 request 缓存 Promise，同一请求只查一次 D1 |
| `hashPassword` | PBKDF2 / 10 万次 / SHA-256 / 256 位输出 |
| `SESSION_DAYS` | 30 天 |

**邮箱的特殊处理**：`getUserFromRequest` 从 `user_emails` 表取邮箱，
`users.email` 只作兜底。原因写在代码里：注册与绑邮箱都只写新表，
而 `emailPenaltyStage()` 读的是 `user.email` —— 不修正的话新用户永远被
判为"未绑定"，注册满 7 天就被限权且绑了也解不掉。

**本轮修复**：`hashPassword` 现在校验盐格式。盐为奇数长度时
`match(/.{2}/g)` 返回 `null`，接着 `null.map()` 抛 `TypeError` —— 对一个
公开导出的函数，这个报错对调用方毫无帮助。

---

## backlinks.js — 约 250 行

**职责**：两件事。

1. **反链预计算**：扫描所有根目录 HTML，提取 `href`，生成
   `json/backlinks.json`（`{目标路径: [{path, title, authorId}]}`）
2. **`page_links` 表维护**：改名 / 删除时同步反链表

**谁在用**：`api/ops/rebuild.js`（手动重建）、`publish-draft` /
`page-rename` / `api/page/move` / `api/page/delete`（触发重建与表维护）。

**几个刻意的设计**：

- 并发限制 3、每个任务后随机延迟 80ms —— Contents API 有 secondary rate limit
- 剥离 `<header>` 整块：非默认板式页面手写的 header 属装饰，不是内容引用
- 只保留 `pages` 表里存在的路径，过滤 `/users`、`/local--files` 之类的误匹配
- 只存 `authorId` 不存用户名，用户改名后无需重建反链

**本轮修复**：

`LINK_RE` 原先是模块级带 `g` 的正则。带 `g` 的 RegExp 有 `lastIndex`
状态，旧代码在每个页面的循环开头手动重置，但那只覆盖"正常跑完"——
循环里一旦 `break` 或抛错，`lastIndex` 会带到下一页，从中间位置开始
匹配、漏掉前面的链接。改成 `makeLinkRegex()` 每次新建。

反证写在 `tests/unit/lib-regressions.mjs`：共享正则 + 中途 `break` 之后，
第二次扫描确实只剩后半段。

**`renamePageLinks` / `removePageLinks` / `renamePageLinksSafe` 的定位**：

审计时一度判定这三个是死代码（全仓 0 处调用）。查下来是**调用点各自
内联了一份实现**：

- `page-rename.js` 的 `renamePageInD1` 内联了两条 `UPDATE page_links`
- `delete-page.js` 的正式页面分支内联了两条 `DELETE FROM page_links`

但 `tests/unit/page-links-migration.mjs` 专门覆盖这三个函数 —— 说明它们是
有意的公共 API。所以本轮没有删，而是**补上了缺失的调用点**：

`delete-page.js` 的**草稿分支**此前完全没清 `page_links`。草稿同样能被
链接（沙盒站的草稿列表、审核讨论里贴的地址），删除后那些行会变成死链，
反链面板一直显示"某人链到了一个已经不存在的草稿"。现在该分支调用
`removePageLinks()`。

`renamePageInD1` 保持内联：改名必须与其它五张表的更新处在同一个
`batch` 里才算原子，换成调用会让中途失败留下"pages 改了、page_links
没改"的半状态。

---

## cache.js — 67 行

**职责**：`cachedJson(context, key, ttl, producer)`，包一层 `caches.default`。

**谁在用**：`api/profile/users-list.js`、`api/meta/roles.js`、
`api/meta/themes.js`、`api/meta/site-stats.js`、`api/search/*` 等只读接口。

**失败行为**：缓存 match 失败 → 继续走生产逻辑；producer 抛错 → 返回
标准 JSON 500（保证前端 `r.json()` 不会因收到 HTML 而失败）；put 失败 →
只 warn，不影响响应。

**注意**：`waitUntil` 是可选的。没有它时缓存写入是裸 promise，可能被
Worker 回收 —— 缓存不命中会退化成每次都查库。当前调用方都传了 context。

---

## drafts.js — 139 行

**职责**：`drafts` 表的 D1 封装，与 `pages.js` 同构。

**谁在用**：`api/draft/index.js`、`api/draft/content.js`、
`api/page/publish.js`、`api/review/decision.js` 等。

**注意**：`getDraft` 的 path **不带**前导斜杠（与 `pages` 相反）。
`upsertDraft` 会自动去掉前导斜杠。

**镜像**：`dumpToGitHub` 导出到 `json/drafts.json`，过滤 `drafts/e2e-*`
（测试草稿不进 git 历史）。由 `scheduleDraftsMirror` 以 6 小时为间隔调度。

---

## email-penalty.js — 179 行

**职责**：未绑定邮箱的梯度惩罚。三个阶段的阈值与放行清单。

| 阶段 | 触发 | 限制 |
|---|---|---|
| 1 | 注册 > 7 天 | 禁"发言"（发帖/评论/上传图片/提交审核） |
| 2 | > 30 天 | 再加禁内容操作（编辑、起草、评分、举报） |
| 3 | > 90 天 | 等同封禁，只留账号管理与绑邮箱 |

**谁在用**：`api/_middleware.js` 在每个写操作上调用；`api/account/bootstrap.js`
把 `stage` 发给前端，`js/account.js` 据此显示提示条。

> ⚠️ **当前实现不生效**：`api/account/register.js:112` 把 `created_at` 写成
> ISO 字符串，而 `email-penalty.js:95` 用 `Number(...) || 0` 读，得到 `0`，
> 第 96 行直接 `return { stage: 0 }`。下面三个阶段对当前注册的账号全都
> 不触发。详见 [backend-api.md](./backend-api.md) 第二节。

**关键点**：`isAllowedByStage` 要区分同路径的读写。`/api/page/content` 与
`/api/forum` 的 GET 在任何阶段都放行 —— 否则第 3 阶段用户连网页都看不了。

**代码里记着两次"许诺了但没实现"**：

- 第 1 阶段原先是 `return true`，`SPEECH_KEYS` 这张表根本不存在
- 第 2 阶段只查 `CONTENT_KEYS`，而那张表里没有 `/api/forum`，于是
  "30 天禁内容"时评论照样能发，比第 1 阶段还宽松

两处都已修，现在三个阶段严格递进。

---

## error-log.js — 88 行

**职责**：写入 `error_logs` 表（7 天保留，由 `bootstrap.js` 的惰性清理负责），
并在配置了 `WEBHOOK_URL` 时推送告警。

**失败行为**：全程静默。错误日志自己出错不能影响主流程。

**本轮修复**：`logError` 增加第五个参数 `ctx`（Worker context）。告警
webhook 原先是 fire-and-forget 的 `fetch().catch()`，Worker 返回后可能
被取消 —— 而告警恰恰是最需要送达的请求。现在挂到 `waitUntil` 上。

**去重**：同一 `source + message` 在 5 分钟内只写一次。

---

## github.js — 约 610 行

**职责**：GitHub App 认证 + Contents API 封装。

**认证流程**：JWT（RS256，10 分钟）→ `/app/installations` 取安装 ID →
换 installation access token（1 小时，缓存 55 分钟）。

**导出**：读写文件、列目录、二进制、乐观锁更新、批量提交、commit 历史、
文件元数据。

**关键设计**：

- `commitMultipleFiles` 用 Git Trees API，**只产生一个 commit**；任何一步
  失败都硬失败，且拒绝 `{sha: undefined}` 进 tree
- `safeUpdate` 用乐观锁 + 随机退避重试（默认 3 次）
- `ConflictError` 是独立异常类型，调用方可据此返回 409

**本轮修复**：

1. 7 处把上游响应体拼进 Error message 的写法收敛到 `upstreamError()`。
   GitHub 的 4xx/5xx 响应体带仓库名、路径、ref、权限提示，而 `api/*` 里
   有 99 处 `error: e.message` 会把它原样回给客户端。
2. 8 处"只带状态码"的 `throw` 补上 `err.status` 字段。message 里带状态码
   只能给人看，代码没法据此区分 404 / 403 / 5xx。

---

## maintenance.js — 约 555 行

**职责**：维护开关。页面请求回 503 HTML，API 回 503 JSON。
**2026-12-05 起分站**：主站与子站可以分开开关。
**2026-12-13 起每站一档**：四个子站不再打包，可单独放出沙盒站。

**谁在用**：根中间件与 `api/_middleware.js` 各调一次；根中间件还额外调
`isReadOnlyBecauseAdminMaintenance` 与 `readOnlyResponse`。

**开关**（`MAINTENANCE_SITES` 常量，或 `env.MAINTENANCE_MODE` 覆盖）：

| 档 | 含义 |
|---|---|
| `all` | 全站（主站 + 四个子站） |
| `main` | 只主站 |
| `sandbox` / `download` / `admin` / `other` | 只挡对应的那一个子站 |
| `subs` | 四个子站一起挡（旧档位，等同同时打开上面四个） |

**当前状态**：所有站点均开放（`MAINTENANCE_SITES` 所有档位均为 `false`）。维护档位由 `MAINTENANCE_SITES` 控制，环境变量仍可覆盖。
历史上曾有主站只读、沙盒站开放的分站状态；目前所有编译期维护档位均已关闭。

env 取值 `on`/`true`/`1` 等同 `all`，`off`/`false`/`0` 全关，
`all`/`main`/`subs`/四个子站名指定单档。未识别的值回落到常量
（不是「非 off 即开」）。

**导出**：

```
SUB_SITE_KEYS                             → ['sandbox','download','admin','other']
maintenanceSites(env)                     → { all, main, sandbox, download, admin, other }
isMaintenanceOn(env)                      → 粗粒度：任一站开着就 true
isSiteInMaintenance(env, siteType, prefix)→ 逐站点判定
isReadOnlyBecauseAdminMaintenance(env, t[, req]) → 审核台维护时主站是否只读（回环请求恒为 false）
isLocalLoopbackHost(requestOrUrl)         → 是否回环主机（localhost / 127.0.0.1 / [::1]）
maintenanceGate(ctx, isApi, siteType, p)  → { response } | { bypassed } | null（回环请求恒为 null）
maintenanceResponse / maintenanceJson     → 503
readOnlyResponse(context, isApi)          → 403（只读态）
```

`isSiteInMaintenance` 的 `siteType` 为 `sub` 时**必须**给子站前缀，缺了或
没登记一律按「挡」处理 —— 宁可多 503 一次，也不让一个正在整改的站漏出来。

**只读态**：审核台维护、主站可浏览时，主站上的写操作（非 GET/HEAD/OPTIONS）
被挡成 **403 + `readonly: true`**，读操作全部放行。用 403 而不是 503 是因为
此刻主站页面完全是好的，503 会让爬虫以为整站挂了；且 403 与
`api/_middleware.js` 里禁言/封禁的临时拒绝语义一致。只读态**不发
`Retry-After`**（那是整站不可用时才发的），`X-FW-Maintenance` 发 `readonly`。

**为什么挂在审核台上**：内容流转的终点是审核台。审核台关着时主站若还能写
就会产生「已提交但没人能审」的内容 —— 草稿卡队列、改名改到正在整改的沙盒
文件、评论进 D1 却没有后台可处理。`download` / `other` 与内容审核无关，
它们挂着不牵制主站写入（这正是从 `subs` 拆开后的收窄）。

响应体里保留 `subsMaintenance: true` 这个旧字段名（前端已有代码按它判断），
另加 `adminMaintenance: true` 表达真实原因。

**`siteType` 的判定**：`_middleware.js` 的 `detectSite()` 是唯一实现，
`api/_middleware.js` 的 `siteTypeOf()` 复刻同一份规则（`_lib` 里没导出
`SUB_SITES`）。`*.pages.dev`、`localhost`、`127.0.0.1`、`[::1]` 一律按 `main` 处理 ——
它们是同一份部署的本地/预览入口。这不构成泄漏：主站的 `MAIN_EXCLUDES` 仍然生效。

**为什么是 503**：搜索引擎把 503 当临时状态，保留索引；404/410 会让页面
直接掉出索引。配套 `Retry-After` 与 `Cache-Control: no-store`（后者必须，
否则维护页被缓存后，站点恢复了用户还在看"维护中"）。

**绕过**：`env.MAINTENANCE_BYPASS` + `?__fw_bypass=<值>`，种一天期 cookie。
不配就完全无法绕过。带凭证的请求在只读判定之前就 return，站长仍然可写。

**本地开发服务豁免（回环主机）**：`isLocalLoopbackHost(requestOrUrl)` 只认请求 URL 主机名为
`localhost` / `127.0.0.1` / `[::1]` 的请求（不解析 DNS、不看任何请求头、不可伪造）。
`maintenanceGate` 在 `isMaintenanceOn` 之后立刻对回环请求返回 `null`，`isReadOnlyBecauseAdminMaintenance(env, siteType, request)`
对回环请求返回 `false`；两个中间件都把 `request` 传入只读判定。`detectSite` / `siteTypeOf` 同时把
`[::1]` 归入主站。所以 `wrangler pages dev` 的本地站点（`http://localhost:8788`、`http://127.0.0.1:8788`）
在全站 503 期间仍可正常浏览、改页面、写接口。公网域名、`*.pages.dev` 预览部署与伪造的
`evil.localhost` / `localhost.evil.com` 不受影响，照常 503 / 只读。

**维护页是自包含的**：不引用任何外部文件。原因是维护门挡的是整站，
`common.css` / `boot.js` 同样返回 503 —— 依赖它们会让维护页变成裸 HTML。
只读态的说明页沿用同一个模板，只换文案包与那个大字。

**两处 304/204 修复**（见文末缺陷表）。

---

## http.js — 约 48 行

**职责**：接口响应与请求工具——`json(obj, status, extraHeaders)`、
`readJsonBody(request)`、`checkContentLength(request, limitBytes)`。

**为什么单独成文件**：这三个函数原先挂在 `auth.js` 里，端点只为借一个
`json()` 也得 import 整个鉴权模块，让 auth 沦为大杂烩。现在 `/api/**`
统一从 `http.js` 取，`auth.js` 只讲"你是谁"（Cookie、会话、密码、
权限守卫），`http.js` 只讲"怎么回话"（Response/Request 样板），两者
互不依赖，`auth.js` 里仍重导出三个旧名字以兼容既有调用。

**谁在用**：85 个端点与两个中间件。`cache.js` 的失败兜底也用它。

**依赖**：仅平台 `Response` / `Request`，不碰 D1、Cookie、会话。

---

## messages.js — 约 110 行

**职责**：站内消息。发送只由服务端调用，不暴露 HTTP 接口。

**谁在用**：审核通知、处罚通知、评论回复提醒。

**数据**：`user_messages` 表。`silent = 1` 的消息仍然入库，但不计入未读数
（用户关掉了对应类型的红点）。

**本轮修复**：`genId` 改用 `crypto.getRandomValues`。原先是
`Date.now()` + 6 位 base36（≈2.2e9 空间），批量发消息集中在同一毫秒时
随机段成为唯一区分，而表上没有 UNIQUE 约束兜底。现在 8 字节 → 16 位 base36。

---

## meta.js — 188 行

**职责**：给 HTML 响应注入 og / twitter / canonical 标签与站点图标。

**谁在用**：根中间件在每条 HTML 响应上调用。

**为什么用字符串拼接而不是 HTMLRewriter**：已经完整读取了内容（首页约
13KB），直接插入最简单可靠。`HTMLRewriter` 的元素回调是流式的，遇到
`<head>` 时还读不到 `<title>`。

**本轮修复**：`rebuild()` 对 304 / 204 原样返回。这条路径**每个条件请求
都会撞** —— 浏览器缓存热了之后发 `If-None-Match`，静态服务回 304，
`new Response(html, {status: 304})` 直接抛 `TypeError`。

---

## mirror.js — 42 行

**职责**：`makeScheduler(metaKey, label, dumpFn)` —— 带间隔限制的镜像调度器。

**机制**：用 `meta` 表记上次镜像时间，间隔不足 6 小时就跳过。

**注意**：必须先 `dumpFn` 成功再写时间戳。反过来的话，一次失败的镜像会
让之后 6 小时都不再尝试。

---

## page-rename.js — 142 行

**职责**：页面路径重命名的公共逻辑。含归档降级（`trimmed-` → `old-`）的
级联下推。

**谁在用**：`publish-draft.js`、`move-page.js`。

**`renamePageInD1` 更新六张表**：`pages`、`forum_comments`、`page_ratings`、
`page_links`（source 与 target）、`pages_fts`。全部在一个 `batch` 里，
失败整体回滚。

**本轮修复**：

1. 归档前缀统一到**下划线**（`old_` / `trimmed_`），并删掉连字符兼容分支。
   历史上这里摇摆过两次（`old_` → `old-` → 回到 `old_`），每次摇摆都留下
   两套规范并存，于是级联探测找不到已存在的归档、每次都当空位。现在仓库里
   的归档文件是 `old_hub.html` / `trimmed_hub.html`，与代码一致。
   注意 ID 内部的连字符不受影响（`theme_faces-world.html`）。
2. `renamePageInD1` 补上 `pages_fts` 同步。`search.js` 的查询是
   `JOIN pages p ON p.path = f.path`，改名后 JOIN 不上，页面从全文搜索里
   彻底消失，直到下次保存才自愈。

---

## pages.js — 约 170 行

**职责**：`pages` 表的 D1 封装。

**谁在用**：几乎所有读页面的端点。

**本轮修复（最高优先级）**：`upsertPage` 从 `INSERT OR REPLACE` 改成
`INSERT ... ON CONFLICT(path) DO UPDATE SET`。

`REPLACE` 的语义是 **DELETE + INSERT**：没有出现在 INSERT 列清单里的列
会被重置为默认值。`pages` 表有一列 `body_text` 不在清单里 —— 它是搜索
索引的纯文本正文（`search-index.js` 写，`search.js` 第二级降级查询读）。

于是每次保存页面都等于把该页的正文索引清空，搜索退化到只匹配标题与标签。

复现与修复验证见 `tests/unit/upsert-preserves-columns.mjs`（用真实 SQLite）。

---

## publish-draft.js — 约 470 行

**职责**：草稿发布的完整流程。写文件、更新索引、归档降级、清理草稿、
同步反链。

**本轮修复**：

1. 归档降级逻辑原先**写了两遍**（一遍用下划线前缀、一遍用连字符），
   两份都执行 —— 第一次永远探测不到文件。删掉错误的那份。
2. 删除重复段时差点把 `syncBacklinksAfterMove` 一起删掉（它唯一的调用
   在被我删掉的那份里）。已恢复，保留原有的 2 秒延迟。

---

## ratelimit.js — 68 行

**职责**：基于 D1 的固定窗口限流。

**谁在用**：登录、注册、改密码、发邮件验证码、上传图片等 15 个写操作。

**策略**：窗口对齐到 `windowMs` 的整数倍，边界不滑动。限流表故障时**放行**
（宁可漏拦不可误拦）。

**本轮修复**：`checkRateLimit` 增加 `context` 参数，把 1% 概率触发的清理
挂到 `waitUntil`。原先裸 promise 在 Worker 返回后可能被取消，清理永远
不发生，`rate_limit` 表只增不减。15 个调用点全部补上了参数。

---

## search-index.js — 约 175 行

**职责**：搜索索引的写入 / 删除 / 回填。

**谁在用**：`api/page/content.js`（保存后索引）、`api/page/delete.js`
（删除后清索引）、`api/search/rebuild.js`（全量回填）、
`_lib/page-rename.js`（改名时同步 `pages_fts`）。

> ⚠️ **两个主写入点没接上**：`api/page/rename.js:123` 与
> `api/page/move.js:407` 各自手写了一份 D1 batch，两份都**没有**同步
> `pages_fts`，改名/移动后该页从全文检索里消失（`search/index.js:83-85`
> 的 `JOIN pages` 匹配不上）。详见 [backend-api.md](./backend-api.md) 第一节。

**容错设计**：所有函数都不抛异常。三个可能的缺失（`pages_fts` 表不存在、
`body_text` 列不存在、索引未回填）都只让搜索降级，不影响页面保存。

**能力探测**：结果按 DB 对象缓存在 `WeakMap` 里。**本轮修复**：缓存的
promise 加了 `.catch`，保证永不 reject —— 否则一旦探测失败，同一个 DB
对象的后续调用永远拿到 rejected promise，索引功能永久失效且无从发现。

---

## sync-backlinks.js — 95 行

**职责**：页面改名后，把**别的页面正文里**指向旧路径的链接改掉。

**与 backlinks.js 的分工**：

- `backlinks.js` 维护 `page_links` 表（结构化数据）
- `sync-backlinks.js` 改文件内容（Markdown / HTML 里的链接文本）

两者配合才完整：不改文件内容，读者点到的还是旧地址。

**机制**：读 `backlinks.json` 拿到引用方列表 → 并发读取 → 正则替换 →
`commitMultipleFiles` 一次性提交（只产生一个 commit）。

**注意**：调用方在 `publish-draft.js` 里延迟 2 秒执行，因为 GitHub 的
Contents API 有读延迟，立即读旧路径可能读到未提交状态。

---

## tag-share.js — 118 行

**职责**：迭代页（`xxx-part1` / `xxx-part2` …）与主页面共用同一套标签。

**为什么写入时同步而不是读取时虚拟化**：列表页、搜索、按标签筛选都直接查
`pages.tags`（`WHERE tags LIKE '%"x"%'`）。写入时保持一致，这些查询一行
都不用动。

**注意**：同时更新 `pages` 与 `drafts` 两张表 —— 只更新其中一张会导致
"草稿里改了标签、发布后没生效"。

---

## user-emails.js — 138 行

**职责**：`user_emails` 表的封装（一个账号可绑多个邮箱）。

**谁在用**：`api/account/bind-email.js`、`api/account/user-emails.js`、
`api/account/bootstrap.js`、`api/account/login-email.js`、
`api/account/register.js`。

**规则**：

- 第一个邮箱自动成为主邮箱
- 不允许删掉最后一个邮箱（否则账号失去登录手段）
- 删主邮箱时自动提升剩下的第一个
- 邮箱统一小写归一

**注意**：文件头明确写着"不再保留 `users.email` 回退分支" —— 两套结构
同时维护容易出现"写进旧表、读走新表"的错位，且已确认迁移完成。

---

## util.js — 约 265 行

**职责**：服务端公共工具。永久封禁哨兵、HTML 转义、路径校验、时间格式化、
迭代页路径归一、HTML 转纯文本。

**几个需要记住的约定**：

| 项 | 约定 |
|---|---|
| `PERMANENT_BAN_UNTIL` | `8000000000000000`（约公元 251322 年）。不能改用 `Number.MAX_SAFE_INTEGER`，那超出 Date 有效范围 |
| `formatBeijingDate` | 固定 +8 偏移，不用 localStorage 时区。中国自 1991 年起无夏令时 |
| `canonicalPagePath` | `xxx-part1.html` → `xxx.html`。与前端 `page-actions.js` 的 `detectIteration()` 必须保持一致 |
| `PAGE_PATH_RE` | 正式页面（含子站前缀），**不含** `drafts/` |
| `DRAFT_PATH_RE` | 允许下划线，因为系统会生成 `_edit_` 后缀 |

**本轮修复**：删除 `escapeAttr()`。它与 `esc()` 函数体逐字相同，而
`functions/` 下除定义外 0 处调用 —— 前端早在 `core.js` 里把两者合并了，
后端没跟上。两个名字做同一件事，容易让人以为"属性转义"与"文本转义"
有语义差别。

---

# 本轮修掉的缺陷

| # | 文件 | 问题 | 影响 |
|---|---|---|---|
| 1 | `pages.js` | `upsertPage` 用 `INSERT OR REPLACE` | **每次保存页面都清空 `body_text`，正文搜索失效** |
| 2 | `delete-page.js` | 草稿分支没清 `page_links` | 删草稿后留死链 |
| 3 | `backlinks.js` | `LINK_RE` 模块级带 `g` | 循环中途退出时 `lastIndex` 残留，漏扫链接 |
| 4 | `auth.js` | `hashPassword` 不校验盐 | 奇数长度盐抛 `TypeError` 而非清晰错误 |
| 5 | `messages.js` | `genId` 用 `Math.random` | 同毫秒批量发送可能碰撞，无 UNIQUE 兜底 |
| 6 | `ratelimit.js` | 清理没挂 `waitUntil` | 清理静默不发生，表只增不减 |
| 7 | `error-log.js` | 告警 webhook 是 fire-and-forget | 最需要送达的请求最容易被回收 |
| 8 | `search-index.js` | capability promise 未 catch | 一旦 reject 会被永久缓存 |
| 9 | `github.js` | 8 处 `throw` 没有 `err.status` | 调用方无法区分 404 / 403 / 5xx |
| 10 | `util.js` | `escapeAttr` 与 `esc` 逐字相同 | 冗余且误导 |
| 11 | `page-rename.js` | 归档前缀用下划线 | 级联下推永远找不到真实文件 |
| 12 | `page-rename.js` | `renamePageInD1` 不同步 `pages_fts` | 改名后页面从全文搜索消失 |
| 13 | `publish-draft.js` | 归档逻辑写了两遍 | 每次发布白跑一轮 GitHub 请求 |
| 14 | `meta.js` / `maintenance.js` | 304/204 重建响应抛错 | 条件请求全部 500 |

# 审计过程中判断错的两处（记下来避免重复）

## 一、`renamePageLinks` 三个函数不是死代码

初判：全仓 0 处调用 → 死代码，删掉。

实际：`tests/unit/page-links-migration.mjs` 专门覆盖它们，说明是有意的
公共 API；真正的缺陷是**调用点各自内联了一份实现**。

结论：函数保留。补上了缺失的调用点（`delete-page.js` 的草稿分支）。

**教训**：判定死代码前先看有没有测试覆盖。有测试 = 有意图。

## 二、`LINK_RE` 的 `lastIndex` 残留条件比我以为的窄

初判：共享正则第二次扫描会漏内容。

实际：`while (re.exec(x))` 循环**跑到返回 `null` 时**，引擎会把
`lastIndex` 归零 —— 正常跑完不残留。

只有**中途退出**（`break` / `throw`）才残留。修复仍然正确（每次新建正则
从根上消除状态），但风险评估下调：`rebuildBacklinks` 的循环体内没有
`break`，只有 `continue`，所以历史影响很小。

**教训**：写反证测试时，先确认反证本身成立。
