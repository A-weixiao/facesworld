# 职员站功能说明

> 姊妹文档：[sandbox-functions.md](./sandbox-functions.md) —— 那一份写**创作侧**，
> 这一份写**治理侧**。两边共用同一批审核记录（`draft_reviews` / `file_reviews` /
> `tag_reviews` / `downloads` / `comment_reports`），只是入口和权限不同。
>
> 所有结论都回代码核对过（`file:line` 可查）。
>
> 当前状态：职员站已开放；仅下载站维护（`MAINTENANCE_SITES.download = true`）。
> 主站、沙盒站和杂项站也已开放；职员站开放后，主站不受审核维护只读限制。

---

# 一、职员站是什么

职员站是**审核与治理后台**，不是公共站点。它只回答三个问题：

1. 有哪些东西等着人处理？
2. 这一件的具体情况是什么，该通过还是拒绝？
3. 处理完之后，记录留在哪、谁负责的？

它和生产内容的边界很清楚：**职员站几乎不产出内容，只推进状态**。唯一的例外是
系统维护页触发的同步与重建，那是在修数据，不是在写页面。

## 1.1 与主站 / 沙盒站的根本区别

| | 主站 | 沙盒站 | 职员站 |
|---|---|---|---|
| 面向 | 全站访客 + 搜索引擎 | 创作者 | 管理员 / 站长 |
| 未登录能看吗 | 能 | 能 | **不能，403** |
| 内容是什么 | 正式页面 | 草稿 | 待处理队列 |
| 主要动作 | 阅读 | 写草稿、提交审核 | 通过 / 拒绝 / 封禁 / 修数据 |
| 索引 | 允许 | `robots` 禁止 | 允许 |

三条访问路径的差异都落在中间件里，见 2.1。

## 1.2 五个页面

| 页面 | 地址 | 干什么 |
|---|---|---|
| 仪表盘 | `/` | 五类待处理计数 + 审核偏好 + 快捷入口 |
| 审核工作台 | `/review?type=…` | 单条审核的主界面，`hash` 决定看哪一条 |
| 违规处理 | `/moderation` | 待处理举报卡片流 + 小号关联线索 |
| 用户管理 | `/users` | 按用户名搜索、改角色、看警告记录 |
| 系统维护 | `/system` | 三个同步/重建按钮 + 错误日志 |

外加一份纯文档 `/admin-guide`（管理员守则，13 节），没有任何脚本，只有正文。

**审核工作台是唯一有实质逻辑的页面**：另外四个是「一屏表单 + 一次 fetch」，
工作台则是九个子模块拼起来的单页应用，见第三章。

---

# 二、进门：三层闸

职员站的门比别的站多两层，顺序不能换。

## 2.1 三层闸的次序

```
请求 → 1. 维护门（MAINTENANCE_SITES.admin）
     → 2. 域名识别（detectSite：admin 子站？）
     → 3. 角色闸（is_admin || is_owner）
     → 4. 子站路径重写（/review → /admin/review）
```

**第 3 步必须在第 4 步之前，而且必须在公共资源放行之前。** 这是有过教训的：
公共白名单 `COMMON` 里有 `users(\/|$)`，本意是放行主站的用户主页
`/users/<名字>`，但职员站上的 `/users` 也会命中它 —— 于是请求在白名单那一步
就 `next()` 了，根本走不到鉴权，未登录访客能直接拿到 `admin/users.html`。
所以代码在 `functions/_middleware.js:295` 把职员站鉴权提到了 `COMMON` 之前，
并且自己维护一份**更窄**的白名单。

## 2.2 职员站的白名单比别处窄

```js
const isAsset =
  path.startsWith('/api/') ||
  /\.(css|js|mjs|woff2?|png|jpe?g|gif|svg|ico|webmanifest)$/i.test(path) ||
  path === '/site.webmanifest';
```

只放样式、脚本、字体、图标和 API。**刻意不放** `/users/xxx`、`/forum`、
`/editor.html` 这些主站公共页 —— 职员站用不到它们，放行只会扩大面。

`/api/` 整段放行看着宽，但 API 自己有 `requireModerator` / `requireOwner`，
所以这里只是"不重复拦"，不是"放过"。

## 2.3 谁能进来

`is_admin` 或 `is_owner`。判定在 `functions/_lib/auth.js:268` 的
`requireModerator`：

```js
if (!r.user.is_owner && !r.user.is_admin) {
  return { error: json({ error: '只有管理员或站长可以操作' }, 403) };
}
```

`requireOwner`（`:242`）更严，只认 `is_owner`。两者的分工贯穿全文：

| 能力 | 管理员 | 站长 |
|---|---|---|
| 看队列、审草稿/图片/标签/资源 | ✅ | ✅ |
| 审自己的草稿 | ❌ | ✅（唯一例外） |
| 删评论、忽略举报 | ✅ | ✅ |
| 禁言 / 封禁普通用户 | ✅（需 2 票） | ✅（立即生效） |
| 永久封禁 | ❌ | ✅ |
| 修改他人 `is_admin` / `trusted` | ❌ | ✅ |
| 系统维护（同步 / 重建） | ❌ | ✅ |
| 看错误日志 `/api/meta/logs` | ❌ | ✅ |

**票制是个容易忽略的点**：管理员点「封禁」并不会立刻生效，而是记一票，
凑够 `REQUIRED_VOTES = 2` 才执行（`punish-user.js:16`、`punish-batch.js:22`）。
站长不受此限。前端在 `ban.js:122` 用 `data.applied` 区分这两种结局：
`applied` 为真才说「已执行」，否则显示后端返回的 `message`（"已记录你的同意"）。

## 2.4 未登录会看到什么

不是 404，是自包含的 403 页（`functions/_middleware.js:76` 的 `render403`）。
它不依赖任何路由，样式内联，正文与状态码一致。

这里曾经是把路径重写成 `/__internal_render_403__` 再 `next()`，指望 Pages 套上
403 状态码 —— 但 Pages 对未知路径回什么取决于配置，可能回 `404.html`，于是
用户看到正文写着"页面不存在"、状态码却是 403。现在改成直接吐一份 HTML。

---

# 三、审核工作台

`/review` 是本页唯一的路由，`?type=` 选队列，`#hash` 选条目。九个子模块各管一摊。

## 3.1 模块分工

| 文件 | 行数 | 职责 |
|---|---|---|
| `context.js` | 231 | 共享 `ctx`、状态标签、差分、`apiGet`/`apiPost` |
| `app.js` | 202 | 入口：解析 `location`、装 `ctx`、派发 |
| `draft.js` | 260 | 草稿 / 图片的详情与决定 |
| `report.js` | 136 | 举报详情与处理 |
| `tag.js` | 113 | 标签审核 |
| `download.js` | 95 | 资源审核 |
| `list.js` | 137 | 无目标时的列表页 |
| `stats.js` | 216 | 统计 / 操作日志 / 错误日志三种只读视图 |
| `ban.js` | 145 | 封禁弹窗 |

拆分前是一个 1637 行的 `review.html`（480 行内联 CSS + 1110 行内联 JS，25 个
函数共享十几个模块级变量）。拆分只改变"东西放在哪"，不改变行为 —— 这是当时
的意图，实际是否成立见第八章。

## 3.2 `?type=` 决定队列

`app.js:29` 的 `TITLE_MAP` 只有四个键：`draft` / `image` / `tag` / `download`。
命中就把标题改成「××审核工作台」，否则保持「审核页」。

`?type=` 同时会传给 `/api/review/list?type=`，后端按同一组键过滤
（`review/list.js:25-133`）。**不在四个键里的值不报错**，只是列表页把五类全渲染
出来而已 —— 因为 `showList()` 只在 `ctx.reviewType` 为空时才加顶部那排
「举报统计 / 操作日志 / 错误日志」链接（`list.js:119`）。

## 3.3 `#hash` 决定看哪一条

五种形态，按 `app.js:101` 的 `dispatch()` 顺序判：

| hash | 形态 | 落到哪个模块 |
|---|---|---|
| `#stats` | 只读视图 | `stats.js` → `/api/moderation/report-stats` |
| `#logs` | 只读视图 | `stats.js` → `/api/moderation/logs` |
| `#errors` | 只读视图 | `stats.js` → `/api/meta/logs` |
| `#report=<id>` | 一条举报 | `report.js` → `/api/moderation/report-info` |
| `#tag=<id>` | 一条标签 | `tag.js` → `/api/review/tag-info` |
| `#download=<id>` | 一条资源 | `download.js` → `/api/downloads/info` |
| `#path=<路径>` | 一条内容 | `draft.js` → `/api/review/info` |
| 都没有 | 列表 | `list.js` → `/api/review/list` |

**顺序有意义**：同时带多个 hash 时，靠前的赢。这个次序刻意与原内联脚本一致。

`hash` 里的值可能含百分号，`app.js:56` 的 `decode()` 解码失败就用原样，不抛错。

`hashchange` 直接 `location.reload()`（`app.js:199`）。不整页刷新地局部重渲染
是做不到的 —— 九个模块没有统一的挂载点概念。

## 3.4 一条内容进来之后：服务端决定视角

`#path=` 的分流不是客户端猜的，而是先问服务端。`app.js:143` 的
`loadContentInfo()` 先按正则判断是草稿还是图片：

```js
const isDraft = /^drafts\/(?:theme_)?[a-z0-9_-]+(?:\.css)?\.html?$/i.test(ctx.targetPath);
ctx.isImage = /^local--files-pending\/[^/]+$/.test(ctx.targetPath);
```

然后请求 `/api/review/info?type=draft|file&path=…`，按响应决定渲染哪个视图：

| 服务端返回 | 前端渲染 | 看到什么 |
|---|---|---|
| `forbidden: true` | 内联「无权限」 | 一句话，没有操作 |
| 无 `canReview` 且无标题 | `renderStatusOnly` | 只有状态标签（作者视角） |
| 否则 | `renderFull` | 完整信息 + 通过/拒绝按钮 |

`canReview` 在服务端算（`review/info.js:165`）：

```js
const canReview = pending && isModerator && (!isAuthor || isOwner);
```

即：**只有待审的、当前用户是审核员、且不是自己的草稿**（站长例外）。
这条规则在 `review/decision.js:95` 又独立实现了一遍，两处必须一致。

## 3.5 审核员在详情页能看到什么

`renderFull`（`draft.js:45`）拼出来的东西：

- 标题、状态徽章（待审核 / 已通过 / 已拒绝 / 已删除 / 已忽略）
- **差分**：编辑副本会带 `originalContent`，与当前内容做行级 LCS 比对
- **预览**：图片直接 `<img>`；板式草稿嵌 `sandbox` 的展示页 `iframe`
- **警告**：服务端算出的骨架缺失、脚本拦截、内容警告

差分是本页最有价值的部分 —— 不看差分等于让审核员重读全文。`context.js:91`
的 `diffLines()` 用最朴素的 LCS，因为审核界面里的文本通常几百行，O(n²) 够用；
超过 400 万格（`n*m > 4000000`）退化成"整段替换"，避免把内存吃光。

## 3.6 服务端自动查的那些项

`review/info.js:68-158` 在返回详情前会拉一次 GitHub 原文做静态检查。这段只对
网页草稿跑 —— 板式文件（`.css` / `theme_*.html`）跳过：

**骨架**（谁都会报，但站长可无视）：
- `<aside id="leftSidebar">`
- `<header class="site-header">`
- `<!-- EDIT_START -->` 与 `<!-- EDIT_END -->`
- `<div id="fw-license-root">`（缺了就无法注入版权声明）

**安全**（仅对非站长生效，`skipSecurityWarnings`）：
- `<script>` 标签、内联 `on*=` 事件、`javascript:` 协议
- `data-fw-on` 的声明式事件总线，只允许
  `toggle` / `add` / `remove` / `scroll` / `copy` / `attr` / `style`
- `attr` 动作禁止改 `on*`、链接/表单/内联样式等危险属性；`src` 仅允许安全的媒体 URL
- `style` 动作禁止改 `position` / `z-index` / `display` / `visibility` / `cssText` 及危险值

**内容警告**（所有人）：
- 命中 `血肉|尸体|内脏|剥皮|断肢|血腥` 却没有 `.tut-warn` / `.notice-box` /
  `.darkblock` 警告块时报一条

这些是**提示**，不是硬拦截。真正决定能不能过的是人。

## 3.7 通过 / 拒绝

`draft.js:195` 的 `decide()` 发 `POST /api/review/decision`（`:236`）
（`{ type, path|pendingPath, decision, reason }`）。服务端的硬规则：

| 规则 | 位置 | 违反时 |
|---|---|---|
| 必须管理员/站长 | `decision.js:37` | 403（权限先于一切） |
| `type` 只能 `draft`/`file` | `:55` | 400 |
| `decision` 只能 `approve`/`reject` | `:58` | 400 |
| 草稿路径正则 | `:69` | 400 |
| 图片路径正则 | `:75` | 400 |
| 记录必须存在 | `:88` | 404 |
| 状态必须是 `pending` | `:89` | 409 |
| 不能审自己的草稿（站长除外） | `:95` | 403 |

**权限检查被刻意提到最前面**，在解析请求体之前。原因写在注释里：原顺序是
"查登录 → 校验请求体 → 查审核记录 → 最后才判角色"，功能上没漏，但会把内部
细节告诉不该知道的人 —— 普通用户传畸形 `decision` 会拿到"decision 必须是
approve 或 reject"，等于在教他怎么调这个接口；传一个存在的记录能拿到 409
"该草稿已被审核"，等于告诉他这条草稿存在且已被处理。提前之后，普通用户对
所有输入只会拿到同一个 403。

**通过草稿 = 发布**：`decision.js` 调 `publishDraft()` 把 `drafts/xxx.html`
搬到根目录并删草稿记录。这是"搬家"不是"改状态"，细节见
`sandbox-functions.md` 的 2.1。

## 3.8 标签 / 资源 / 举报的详情页

三者结构一致，都是「一屏信息 + 通过/拒绝」：

| | 详情接口 | 决定接口 | 决定后的副作用 |
|---|---|---|---|
| 标签 | `/api/review/tag-info?id=` | `/api/review/tag-decision` | 通过则把标签写进页面 |
| 资源 | `/api/downloads/info?id=` | `/api/downloads/review` | 通过则资源可被下载 |
| 举报 | `/api/moderation/report-info?id=` | `/api/moderation/report-decision` | 见 4.2 |

标签与举报的详情接口是 `requireLogin` + 返回 `forbidden: true` 的组合，不是直接
403 —— 因为作者本人也能看自己的（只有状态，没有 `canDecide`）。资源详情接口
则是完全公开的，因为它复用了下载中心的公开详情端点（见第八章 D-1）。

## 3.9 三种只读视图

`stats.js` 管三个 hash，共同点是"只读 + 列表"，与需要操作按钮的条目不是一回事。

**`#stats` 举报统计**（`/api/moderation/report-stats`）：按被举报次数排序，
每行显示总数 / 待处理 / 已删除 / 已忽略，以及首末次的时间区间。

界面上有一句提示，说明这个视图怎么用：被举报次数多但都"已忽略"，可能只是
争议内容；被举报次数多且"已删除"占比高，才是升级处置的依据。除站长外，
每行带一个「封禁」按钮直接开弹窗。

**`#logs` 操作日志**、**`#errors` 错误日志**：前者是管理动作流水
（`/api/moderation/logs`，`requireModerator`），后者是系统异常
（`/api/meta/logs`，**`requireOwner`**）。

**这两个视图的权限不同**，是个容易踩的坑：管理员能看操作日志，但点错误日志
会拿到 403。

---

# 四、违规处理

`/moderation` 是卡片流，两块：待处理举报、小号关联线索。二者共用
`/api/review/list` 的 `?type=report` 与 `?type=alt`。

## 4.1 为什么这里不用 `fw.ui`

本页的确认框用的是原生 `confirm()`，不是站点的 `fw.ui.confirm`。这是全站少见的
例外 —— 页面写于早期，没跟着统一。结果是这里的确认框样式与别处不一致。

同样，删除成功与否只看 `r.ok`，不读响应体的 `error`，失败时统一弹「操作失败」。
**这与站点其他部分反复强调的"不要静默失败"相悖**，是有待收敛的地方。

## 4.2 删除评论是什么语义

`report-decision.js:47` 的 `delete` 不是删一条，是删整棵子树：

```sql
WITH RECURSIVE descendants(id) AS (
  SELECT id FROM forum_comments WHERE id = ?
  UNION ALL
  SELECT c.id FROM forum_comments c
  INNER JOIN descendants d ON c.parent_id = d.id
) SELECT id FROM descendants
```

原实现只删一层子评论，三层以上嵌套时孙辈会成为孤儿。改成递归 CTE 后与
`forum.js` 的删除逻辑一致。

删完还要把涉及该评论的**所有待处理举报**标记为 `deleted`（`:89-93`）—— 即便评论
已在别处被删，这一步仍要执行，否则举报列表里会留下永远点不动的孤儿条目。

`ignore` 分支只改 `comment_reports.status = 'ignored'`，不动评论。

两种结局都会给举报人发站内消息（`:118`）：删除是「您举报的评论已被删除。」，
忽略是「您举报的评论经审核后未被处理。」。

## 4.3 小号关联线索

数据来自 `alt_accounts` 表，每行是"两个账号存在同设备登录记录"。
两个动作：

- **实施双封（7 天）**：`POST /api/moderation/punish-batch`
- **驳回线索**：同一个端点，`{ targetIds: [], altId, ignore: true }`

## 4.4 `punish-batch` 的护栏

这个端点原版直接 `UPDATE users SET ban_until`，没有任何检查 —— 管理员可以封站长、
封自己、对不存在的 id 写脏数据，`punish-user.js` 里那套保护被整条绕过。
现在补了三道（`punish-batch.js:48-57`）：

1. 不能对站长动手（否则管理员一封就能接管全站）
2. 不能对自己动手
3. 封另一个管理员需要双票

第 3 条的实现是给每个管理员目标插一票，数到 2 才真封（`:97-124`）。

---

# 五、用户管理

`/users` 是「**输入完整用户名** → 看资料 → 改角色/看警告」。刻意不做模糊搜索 ——
页面上那句 placeholder 写的是「输入完整的用户名进行搜索」。

三个动作：

| 按钮 | 端点 | 权限 |
|---|---|---|
| 设为管理员 / 取消管理员 | `/api/moderation/set-admin` | `requireOwner` |
| 设为信任 / 取消信任 | `/api/moderation/set-trusted` | `requireOwner` |
| 警告记录 | `/api/moderation/warn-list?userId=` | 本人 / 管理员 / 站长 |

**前两个只有站长能点。** 管理员能看到按钮，点了会拿到「只有站长可以操作」的 403
—— 按钮没有做角色判断，是个已知的体验问题。

`trusted` 这个字段在 `users-list` 里也返回了：管理页的「设为信任」按钮要显示
当前状态，缺这个字段就永远显示「设为信任」，点一次成功之后看起来什么都没发生
（`profile/users-list.js:16` 的 SELECT 列表、`:31` 的 `trusted: !!u.trusted`）。

## 5.1 警告记录

`warn-list` 返回该用户收到的所有警告，前端拼成一段文本弹窗，格式是
`[级别] 理由 - 时间`。级别由发警告时决定（见 `warn-user.js`），本页只读。
撤销警告仅站长可用。

---

# 六、处分体系

警告、禁言、封禁是三个不同量级的手段，用错地方比不用更麻烦。

## 6.1 三种手段的边界

| 手段 | 影响 | 何时用 |
|---|---|---|
| 警告 | 只留记录，不限制任何功能 | 第一次、情节轻微、多半是无知 |
| 禁言 `mute` | 不能发评论，其他一切正常 | 言论失当但仍有贡献能力 |
| 封禁 `ban` | 不能登录 | 屡教不改、恶意破坏、小号规避 |

**警告是最该优先用的那个** —— 它可撤销、有记录、不激化。禁言排在中间是因为
它只切掉"说话"这一项权利，比封号留了更多回旋余地。

## 6.2 时长档

后端接受的分档是**1 小时至 7 天**（`punish-user.js:14-15`）：

```js
const MIN_DURATION_MS = 60 * 60 * 1000;        // 1 小时
const MAX_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 天
```

超出范围回 400「时长需在 1 小时到 7 天之间」（`:53`、`:58`）。前端
`ban.js` 给的档位是 1 小时 / 6 小时 / 1 天 / 3 天 / 7 天 / 永久。

**永久封禁有两个额外限制**（`:42-49`）：只有站长能发起，且只能配 `ban`——
`mute` 不存在永久。永久封禁的 `ban_until` 存的是一个哨兵值
（`_lib/util.js` 的 `PERMANENT_BAN_UNTIL`），不是"很大的数"，判断时用
`isPermanentBan()`，不要直接比大小。

## 6.3 两票制

管理员点「封禁」不会立刻生效，而是往 `punishment_votes` 记一票，
凑够 `REQUIRED_VOTES = 2` 才执行（`punish-user.js:16`、`punish-batch.js:22`）。
站长不受此限，点下即生效。

投票靠 `INSERT OR IGNORE` 去重 —— 撞唯一键时 `changes` 为 0，说明这人已经投过
（`punish-user.js:105`）。所以同一个人反复点不会刷票。

生效后该目标的选票会被清空（`punish-batch.js:137`），避免残留影响下一次处置。

前端用 `data.applied` 区分两种结局（`ban.js:122`）：真才说「已执行」，
否则显示后端返回的 `message`（"已记录你的同意…"）。**这个区分很重要** ——
不区分的话，管理员会以为封了，实际只是记了一票。

## 6.4 三道硬保护

无论谁调用，下面三条都在服务端拦（`punish-user.js:68-69`）：

1. **不能对站长动手**（403「不能对站长使用此功能」）—— 否则管理员一封就能接管全站
2. **不能对自己动手**（400「不能对自己使用此功能」）—— 会把自己锁死
3. **目标必须存在**（404「用户不存在」）—— 防止对脏 id 写数据

前三者在 `punish-batch.js` 里也补了一遍。那个端点原版直接
`UPDATE users SET ban_until`，没有任何检查，`punish-user.js` 里整套保护被绕过。
现在三处都补齐（`punish-batch.js:48-57` 的注释记录了这件事）。

## 6.5 重复处置会被拒

对已被禁言的人再禁言回 409「该用户当前已被禁言」，对没被禁言的人解禁回
400「该用户当前未被禁言」（`punish-user.js:75-78`）。这不是麻烦 ——
它保证了"状态字段不会被无意义地覆写"，也让人不会误以为延长了时长。

---

# 七、系统维护

`/system` 三个按钮，全部 `POST /api/ops/rebuild`，**全部 `requireOwner`**：

| 按钮 | `type` | 干什么 |
|---|---|---|
| 同步 pages.json | `pages-mirror` | 把 D1 的 `pages` 表镜像到仓库的文件 |
| 同步 drafts.json | `drafts-mirror` | 同上，`drafts` 表 |
| 重建全站反链 | `backlinks` | 重算 `page_links` |

外加一块"错误日志（最近 50 条）"，走 `/api/meta/logs?limit=50`。同样 `requireOwner`。

**这一页是职员站唯一会写数据的地方**，但写的是索引与镜像，不是页面正文。
点「同步」不会改任何一篇内容 —— 改动的是派生数据。理解这一点很重要：它看起来
像"重新发布全站"，实际不是。

失败时用原生 `alert` 弹「失败: xxx」，同样没用 `fw.ui`。

---

# 八、功能层面的缺陷

下面每条都回代码核实过。**这一章读起来比前六章重要** —— 因为它记录的是
"文档描述的行为"与"代码实际行为"之间的差距。

标注【已修】的是 2026-12-15 这一轮修掉的，保留原文作为回归依据。

## D-1【已修】资源审核详情永远打不开

`admin/review/download.js:20` 请求 `/api/downloads/info?id=`，而这个端点只查
`status = 'approved'` 的记录（`downloads/info.js:16`）：

```sql
SELECT * FROM downloads WHERE id = ? AND status = 'approved'
```

待审资源的 `status` 是 `'pending'`（`downloads/index.js:117` 写入时写死），
所以审核员点开任何一条待审资源，拿到的都是 404「找不到该资源」。

**结果：资源审核队列能列出来，但一条也审不了。**

修法（已落地）：给 `info` 加一个仅审核员可用的 `?includePending=1` 分支 ——
只有 `is_admin || is_owner` 时才放宽过滤，普通用户带了也无效，退回公开视图。
审核台请求带上了这个参数；同时状态徽章与按钮改为按记录的 `status` 渲染，
审核完再打开不会再显示「待审核」。

## D-2【已修】封禁弹窗必崩：两个变量没声明

`admin/review/ban.js` 里 `banModalEl` 和 `banTargetId` 从未声明就直接赋值：

```js
16:  if (banModalEl) return banModalEl;        // ReferenceError
17:  banModalEl = document.createElement('div');
67:  banTargetId = targetId;
```

拆分前它们是内联脚本的 `let`（`a3bebde^:admin/review.html:1483`
的 `let banModalEl = null;`），拆到模块作用域时漏了声明。ESLint 报 40 余条
`no-undef`。

**后果**：审核台点「封禁作者」抛 `ReferenceError: banModalEl is not defined`，
弹窗不出现。举报详情页和举报统计页的封禁入口全部失效。

修法（已落地）：两个变量已在 IIFE 内声明。同文件原先裸调 `loadReport()`
（定义在 `report.js`，本文件没有绑定）也换成了 `refreshCurrentView()`，
按 `ctx.reportId` / `ctx.statsMode` 选刷新哪个视图，不再依赖别的模块的局部函数名。

## D-3【已修】标题元素不存在，`?type=` 一带就崩

`app.js:24`：

```js
ctx.titleEl = document.getElementById('reviewPageTitle');
```

但 `admin/review.html` 里**没有**这个 id 的元素 —— 全文只有 `<h1>审核页</h1>`，
没有 id。于是 `ctx.titleEl` 是 `null`，而 `:37-38` 在 `?type=` 命中 `TITLE_MAP`
时无条件写 `ctx.titleEl.textContent = title`：

```js
TypeError: Cannot set properties of null (setting 'textContent')
```

**后果**：侧栏四个入口全是 `?type=draft|image|tag|download`，所以
**从侧栏点进审核台必定崩溃**，`rvContent` 停在"正在加载…"。

修法（已落地）：`review.html` 的 `<h1>` 补上 `id="reviewPageTitle"`；
`app.js` 写标题前判空，且启动时若找不到 `rvContent` 直接返回，
以后改 HTML 不会再把整页卡死。

## D-4【已修】审核成功提示之后界面不刷新

`draft.js:244` 的 `decide()` 成功后调用 `loadInfo()`，但 `loadInfo` 是
`app.js` 里的局部函数，没有挂到任何全局对象上 —— 这里报
`ReferenceError: loadInfo is not defined`，刷新失败。

在它之前 `:243` 已经弹了「已通过。」，所以**用户看到的是成功提示，界面却停在
旧状态**。再点一次「通过」，服务端返回 409「该草稿已被审核」，弹「操作失败」。

修法（已落地）：改用 `ctx.reload()`（app.js 注入的派发函数），重新拉 info 并重绘。

## D-5【低】两套确认框并存

`/moderation`、`/system`、`/users` 三个页面用原生 `confirm` / `alert`，
审核工作台用 `fw.ui.confirm` / `fw.ui.alert`。同一站内两种交互样式，
是早期页面没跟着统一的历史遗留。

## D-6【低】管理员能看见站长专属按钮

`/users` 的「设为管理员」「设为信任」对管理员也显示，点了才拿到 403。
按钮应当按角色隐藏或置灰，而不是让人点了才知道不行。

## D-7【低】错误日志入口对管理员不可用

`#errors` 在列表页对所有人显示（`list.js:123`），但
`/api/meta/logs` 是 `requireOwner`。管理员点进去拿到 403。
与 D-6 同类：入口的可见性没有跟权限对齐。

---

## 核实过不是问题的

逐条回代码核对时，下面几处初看可疑、核对后确认正确。列出来是为了避免
被反复重新怀疑。

| 怀疑点 | 核对结果 |
|---|---|
| 标签审核按钮的显示条件 | `tag.js:42` 用 `info.canDecide`，后端 `tag-info.js:42` 确实返回这个字段；无权限时 `:29` 返回 `forbidden: true`，前端 `:27` 处理了 |
| 通知偏好的下限 | `preferences.js:38` 拦在 400，前端也拦了一道 |
| 队列会不会漏掉某一类 | `review/list.js` 五类各查一次，`alt` 单独一支，没有共用 `WHERE` 导致的互斥 |
| `users-list` 要不要鉴权 | 它本来是公开的，前端下载页要用；`trusted` 暴露是它的真实风险，见 `backend-api.md` |

---

# 九、权限矩阵

服务端判定的完整对照。**"前端隐藏"不算数** —— 下面每一行都是服务端的实际行为。

| 动作 | 端点 | 未登录 | 普通用户 | 管理员 | 站长 |
|---|---|---|---|---|---|
| 进站（HTML） | 中间件 | 403 | 403 | ✅ | ✅ |
| 看队列 | `review/list` | 401 | 403 | ✅ | ✅ |
| 看内容详情 | `review/info` | 401 | 403* | ✅ | ✅ |
| 审草稿 / 图片 | `review/decision` | 401 | 403 | ✅ | ✅ |
| 审自己的草稿 | 同上 | 401 | 403 | **403** | ✅ |
| 看标签详情 | `review/tag-info` | 401 | 仅自己 | ✅ | ✅ |
| 审标签 | `review/tag-decision` | 401 | 403 | ✅ | ✅ |
| 看资源详情 | `downloads/info` | ✅ | ✅ | ✅ | ✅ |
| 审资源 | `downloads/review` | 401 | 403 | ✅ | ✅ |
| 看举报详情 | `moderation/report-info` | 401 | 仅自己 | ✅ | ✅ |
| 删评论 / 忽略举报 | `moderation/report-decision` | 401 | 403 | ✅ | ✅ |
| 禁言 / 封禁 | `moderation/punish-user` | 401 | 403 | ✅（2 票） | ✅ |
| 永久封禁 | 同上 | 401 | 403 | **403** | ✅ |
| 双封小号 | `moderation/punish-batch` | 401 | 403 | ✅（2 票） | ✅ |
| 看操作日志 | `moderation/logs` | 401 | 403 | ✅ | ✅ |
| 举报统计 | `moderation/report-stats` | 401 | 403 | ✅ | ✅ |
| 看错误日志 | `meta/logs` | 401 | 403 | **403** | ✅ |
| 改 `is_admin` | `moderation/set-admin` | 401 | 403 | **403** | ✅ |
| 改 `trusted` | `moderation/set-trusted` | 401 | 403 | **403** | ✅ |
| 系统维护 | `ops/rebuild` | 401 | 403 | **403** | ✅ |
| 审核偏好 | `moderation/preferences` | 401 | ✅ | ✅ | ✅ |

\* `review/info` 对普通用户是"按角色返回不同视图"：作者本人拿到只有状态的
响应，其他人拿到 `forbidden: true`。不是一刀切 403。

**「管理员 403」那七行是这张表最该记住的部分** —— 它们不是遗漏，是设计：
改角色、看系统错误、动生产数据，这些都不该由"被授予了审核权"的人来做。

---

# 十、与其它系统的接口

## 10.1 与沙盒站共用审核记录

两边读写同一批表，但角色相反：沙盒站**写**（提交审核），职员站**读**（处理）。
一张草稿的完整旅程：

```
沙盒站 POST /api/review/submit   → draft_reviews 插一行 status='pending'
                                          ↓
职员站 GET /api/review/list      → 列出来
职员站 GET /api/review/info      → 看详情 + 差分
职员站 POST /api/review/decision → approve 则 publishDraft() 搬家到根目录
                                   reject 则只改 status + reject_reason
                                          ↓
沙盒站 GET /api/review/info      → 作者看到结果（只有状态，没有按钮）
```

**作者与审核员看的是同一个端点**，区别只在响应内容。这让"作者确认结果"不需要
另开一条路。

## 10.2 审核偏好影响什么

`/`（仪表盘）底部四个复选框写进 `users.review_prefs`，经
`/api/moderation/preferences` 保存。至少保留一项，否则 400
（`preferences.js:37`）。

这个偏好**只影响通知**，不影响队列可见性 —— 关掉"草稿审核"之后，草稿仍然出现在
`/review?type=draft` 里，只是不再给你发待审通知。这一点界面上写清楚了
（"关闭某项后，系统将不再向你发送该类别的待审通知"）。

## 10.3 主站只读与职员站的关系

主站进入只读的判定条件是**审核台关着**，不是"任一子站关着"。原因很直接：
内容流转的终点是审核台，审核台关着时主站若还能写，就会产生"已提交但没人能审"
的内容。实现见 `backend-lib.md` 的 `isReadOnlyBecauseAdminMaintenance`。

所以职员站 503 期间，主站是"能看不能改"的状态：写操作 403 + `readonly: true`。

---

# 附录：端点速查

| 端点 | 方法 | 权限 | 用途 |
|---|---|---|---|
| `/api/review/list` | GET | moderator | 五类队列 + 小号线索 |
| `/api/review/info` | GET | login | 一条内容的详情（按角色分视图） |
| `/api/review/decision` | POST | moderator | 通过 / 拒绝草稿或图片 |
| `/api/review/tag-info` | GET | login | 一条标签审核的详情 |
| `/api/review/tag-decision` | POST | moderator | 通过 / 拒绝标签 |
| `/api/downloads/info` | GET | 公开 | 资源详情（**仅 approved**，见 D-1） |
| `/api/downloads/review` | POST | moderator | 通过 / 拒绝资源 |
| `/api/moderation/report-info` | GET | login | 一条举报的详情 |
| `/api/moderation/report-decision` | POST | moderator | 删评论 / 忽略举报 |
| `/api/moderation/report-stats` | GET | moderator | 举报统计 |
| `/api/moderation/logs` | GET | moderator | 操作日志 |
| `/api/moderation/preferences` | GET/POST | login | 审核通知偏好 |
| `/api/moderation/punish-user` | POST | moderator | 禁言 / 封禁 / 解封 |
| `/api/moderation/punish-batch` | POST | moderator | 小号关联双封 |
| `/api/moderation/set-admin` | POST | owner | 改管理员 |
| `/api/moderation/set-trusted` | POST | owner | 改信任 |
| `/api/moderation/warn-user` | POST | moderator | 发警告 |
| `/api/moderation/warn-list` | GET | login | 看警告记录 |
| `/api/meta/logs` | GET | owner | 错误日志 |
| `/api/ops/rebuild` | POST | owner | 同步 pages/drafts 镜像、重建反链 |

**路由命名的一个坑**：本站部署形态下只注册 `onRequest` / `onRequestGet`，
只导出 `onRequestPost` 的端点会 404（实测）。所以很多只有 POST 语义的端点
入口直接叫 `onRequest`，各文件末尾都有同一句注释说明这件事。
