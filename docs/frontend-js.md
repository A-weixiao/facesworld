# 前端 JS 逐文件说明

> 按首字母排序。每个文件写三件事：**它是干什么的**、**功能是否完整**、
> **用户看到什么**（布局与具体文字）。
>
> 状态标记：`已审` = 完整分析过；`待审` = 尚未展开。
>
> 本文只记录**当前行为**，不写"应该怎样"。发现的问题会单独标注。

---

## account.js — 已审（891 行）

### 作用

全站账号系统的唯一入口。在 `boot.js` 的 BASE 预设里排第 6 位，**每个页面都加载**。
三件事：

1. 往 `.site-header` 注入账号区（右上角）
2. 提供登录 / 注册 / 邮箱登录弹窗
3. 拉取并缓存全站角色数据（`fw.roles`），供所有页面渲染作者名、角色标签、头像

### 对外接口

| 函数 | 用途 |
|---|---|
| `fw.getCurrentUser()` | 当前登录用户对象，未登录为 `null` |
| `fw.openAuth(mode)` | 打开弹窗，`mode` = `login` / `register` / `email-login` |
| `fw.userLink(idOrName)` | 生成用户主页链接，优先用 UID |
| `fw.rolesReady` | `Promise`，bootstrap + roles 都完成时 resolve |
| `fw.roles` | 角色缓存（owners / admins / avatars …） |
| `fw.authorIsAlive(record)` | 该作者账号是否还在 |
| `fw.renderAvatar(name, cls, deleted, id)` | 头像 HTML |
| `fw.displayName(name, id)` | 用户名 + 角色标签 HTML |
| `fw.displayNameById(id, fallback)` | 同上，按 UID 查实时用户名 |
| `fw.liveUsername(id, fallback)` | 纯文本当前用户名 |

### 接口约定（已逐字段核对后端）

| 前端调用 | 后端文件 | 字段 |
|---|---|---|
| `POST /api/login` | `login.js` | `username` `/` `password` |
| `POST /api/login-email` | `login-email.js` | `email` `/` `code` |
| `POST /api/register` | `register.js` | `username` `/` `password` `/` `email` `/` `emailCode` `/` `website` `/` `turnstileToken` |
| `POST /api/send-email-code` | `send-email-code.js` | `email` `/` `purpose` |
| `GET /api/bootstrap` | `bootstrap.js` | 返回 `{ user }` |
| `GET /api/messages?count=1` | `messages.js` | 返回 `{ unread }` |

`bootstrap` 返回的 `user` 含 `id` / `username` / `avatar_url` / `is_owner` /
`is_admin` / `email` / `emailMasked` / `emailPenaltyStage` / `stylePluginId` /
`tab_size` 等，全部与前端用法对应。

### 前端表现

**未登录**，右上角两个按钮，1280 宽视口下位置约 `x=1022, y=72`，整组 **136×33px**：

```
[ 登录 ]  [ 注册 ]
```

样式：`padding: 5px 14px`，`font-size: 0.82rem`，圆角 4px。
「注册」带 `.primary`，字色 `--text-primary`、边框 `--border-hover`（比「登录」亮一档）。

**登录弹窗**，居中，**380×385px**，自上而下：

```
登录                          ← 标题，居中，letter-spacing 4px
[ 用户名                    ]
[ 密码                      ]
还没有账号？去注册              ← 0.82rem 灰字，链接带虚线下划线
使用邮箱登录                   ← 13px
[ 取消 ]  [ 登录 ]            ← 右对齐
```

三种模式的差异：

| 模式 | 可见字段 | 协议行 | 提交按钮 |
|---|---|---|---|
| 登录 | 用户名、密码 | 隐藏 | 可用 |
| 注册 | 用户名、邮箱地址、验证码+获取、密码、Turnstile | **显示** | **禁用**（需勾协议 + 过验证） |
| 邮箱登录 | 邮箱地址、验证码+获取 | 隐藏 | 可用 |

**已登录**，账号区变成一张卡片，**159×38px**：

```
┌─────────────────────┐
│ (A) A_weixiao    ③ │
└─────────────────────┘
```

- 头像 26px 圆形。无 `avatar_url` 时是**首字母 + 用户名哈希色**，
  `A_weixiao` → 色相 348 → `rgb(150, 44, 65)` 暗红
- 用户名 0.85rem，最大宽 120px，超出省略号
- 未读红点：白字红底 `#e05050`，16px 高，圆角 8px；**超 99 显示 `99+`**
- 整卡是链接，指向 `/users/<UID>`
- 沙盒站下链接会带主站绝对地址

**未绑邮箱提示条**，贴窗口底部（`z-index: 9000`），1280 宽下 **1270×56px**：

```
你还没有绑定邮箱。注册已超过 30 天，编辑与评分功能已暂停。  [ 去绑定 ]  ×
```

- 顶部 1px `#c08030` 橙色边
- 「去绑定」橙底白字，跳 `/users/<uid>`；右侧 × 关闭
- **24 小时内只出现一次**（`localStorage` 键 `fw-email-remind-at`）
- 文案随阶段变：7 天「发言功能已暂停」/ 30 天「编辑与评分功能已暂停」/
  90 天「内容操作已全部暂停」
- 站长永不提示

### 已验证的行为

- 表单校验逐条：空用户名 / 非法字符 / 全数字 / 密码短 / 邮箱格式 / 缺验证码，
  文案均正确
- Turnstile 联动：未勾选或未验证时提交按钮禁用；验证过期会重新禁用
- 防抖：打开 1.5 秒内提交 → 「操作过快，请稍后再试」
- 防重：提交后按钮变「注册中…」并禁用，连点不发第二次
- 验证码倒计时 60 秒，期间按钮禁用
- `/api/roles` 挂掉时 `rolesLoaded=true`、`rolesLoadFailed=true`，页面不报错
- 已注销作者显示 `<span class="deleted-user">`，无 fallback 时显示 `de-registered`

### 本轮改动

- 邮箱行拆成两行：邮箱独占一行，验证码与「获取验证码」各占一半
  （详见 commit `67ca9c0`；两半等宽需同时统一水平内边距，`flex-basis`
  只分配内容区）
- `maybeShowEmailReminder()` 里 `isUserPage` 判断的两支调用完全相同，
  删掉其中之一；注释改成与代码一致
- 补 Esc 关闭弹窗（跳过输入法组合中的 Esc），关闭时清掉倒计时定时器

---

## author.js — 已审（487 行，`page-actions/`）

### 作用

页面底部「作者」工具卡片的内容。渲染作者列表并允许原作者管理共同创作者。

依赖 `page-actions.js` 传入的 `ctx`：`record` / `pagePath` / `esc` /
`escapeAttr` / `closeAllBlocks`。页面未收录（`record._isEmpty`）时直接退出。

### 数据结构

`record.author` + `record.authorId` 是原作者；
`record.coAuthors` 是共同创作者数组，元素可以是：

- 字符串（旧数据，只有名字）
- `{ name, id, label }` 站内用户
- `{ name, external: true, label, avatar, links: [{platform, url}] }` 外站协作者

### 前端表现

点底部「作者」卡片，展开**作者块**：

```
本页作者                    [删除共同创作者]     ← 按钮仅原作者可见
┌──────────────────────────────────┐
│ (A) A_weixiao  [原作者]           │  ← 首字母头像 + 名字 + 标签
│ (H) helper     [协助者]      [−]  │  ← 移除按钮仅在移除模式显示
│ (O) outsider   [外站作者]         │  ← 外链多人时是按钮
│ [+]                              │  ← 原作者可见
└──────────────────────────────────┘
```

- 标签：原作者固定「原作者」；共同创作者用数据里的 `label`，缺省「共同创作者」
- 已注销作者：名字变 `de-registered`，样式 `deleted-user`，整项不可点
- 外站协作者：无 `links` 时 `title="未注册贡献者"`；1 个链接时整项是 `<a>`
  （`target="_blank"` + `rel="noopener noreferrer"`）；多个链接时是按钮
- 点「删除共同创作者」进入移除模式：按钮变「完成」，每个共同创作者左侧
  出现 `−`，「+」按钮隐藏
- 外站协作者多人时点击弹出**外站协作者弹窗**：头像（无则首字母占位）、
  名字、标签、链接列表（每个带 `↗`）、「关闭」按钮

### 已验证的行为

- 三个角色视角：原作者（有「+」和移除按钮）、普通访客（只读）、未登录（只读）
- 添加：用户名 → 传 `username`；纯数字 → 传 `userId`
- 移除：传 `{action:'remove', path, name, userId}`
- 标签长度 2-5 码点，空标签允许（后端 `rawLabel || DEFAULT_LABEL` 兜底）
- 服务端报错显示在弹窗内且不关闭弹窗，按钮恢复可用
- 外站弹窗支持 Esc / 点遮罩 / 「关闭」三种关法

### 本轮改动

移除了 `removeCoauthor` 的 `isExternal` 分支。它读的 `data-external`
属性全站从未被写入（只在读取处出现一次），且外站协作者本来就不渲染移除
按钮，所以那个分支永远不可达。

### 已知限制

外站协作者的移除要站长在 GitHub 上手工改 `pages.json`，前端不提供入口
——这是设计取舍，源码里有注释说明。

---

## boot.js — 待审

---

## color-luma.js / color-picker.js / custom-color.js / custom-color-early.js — 待审

---

## config.js — 待审

---

## content.js — 待审

---

## core.js — 待审

---

## download-home.js / download-info.js / download-upload.js — 待审

---

## email-check.js — 待审

---

## fw-events.js — 待审

---

## history.js — 待审

---

## host-detect.js — 待审

---

## layout.js / layout-sites.js — 待审

---

## list-page.js — 待审

---

## page-actions.js — 部分审

### 已验证

- 正常时渲染 9 张工具卡片
- `/api/pages` 失败（断网 / 500 / 非法 JSON）时整块消失且无提示 —— **已修**，
  现在显示「工具卡片加载失败 [重试]」
- 页面未收录时按钮禁用，`title` 为「该页面尚未收录到索引」

### 待补

`page-actions.js` 主流程之外的分支（编辑、移动、删除、归档、转换）尚未逐个验。

---

## plugins.js — 待审

---

## rating.js / rename.js / source.js / tags.js — 待审

---

## resourcepacks.js — 待审

---

## sandbox.js / sandbox-home.js — 待审

---

## spa.js — 待审

---

## theme-editor.js / theme-init.js — 待审

---

## user-page.js — 待审（2189 行，最大的文件）

---

# 附：本轮在 `/js/` 下修的问题

| 文件 | 问题 | 影响 |
|---|---|---|
| `admin/users.html`（内联脚本） | 「设为信任」按钮没有任何事件绑定 | 点了完全没反应 |
| 同上 | 信任状态从不回显 | 点成功也看不出变化 |
| 同上 | 搜索无结果时静默隐藏结果区 | 分不清"没搜到"还是"按钮坏了" |
| 同上 | 接口失败只 `alert(e.message)` | 用户看到 `Failed to fetch` 之类的英文 |
| 同上 | `u.username[0]` 直接下标 | 用户名为空串时抛错 |
| 同上 | 无回车搜索 | 只能点按钮 |
| `functions/api/users-list.js` | 返回体缺 `trusted` 字段 | 与上一条回显问题配套 |
| `js/page-actions.js` | 整链只有 `console.error`，界面无提示 | 卡片区静默消失 |
| `js/account.js` | `isUserPage` 两支等价 | 注释误导（行为不变） |
| `js/page-actions/author.js` | `data-external` 从未写入 | 死分支 |

# 附：扫到但不是 bug 的（避免重复排查）

| 位置 | 现象 | 为什么不是问题 |
|---|---|---|
| `theme-editor.js:76` | `ta` 未判空 | 上一行刚用 `innerHTML` 建出来 |
| `page-actions.js:389,446` | 按钮未判空 | 同一函数内动态生成后才绑定 |
| `rename.js:90` | `titleInput` 未判空 | 三个分支都会建这个元素；`pathInput` 判空是因为草稿模式确实不建它 |
| `user-page.js:1616,1715` | 未判空 | 只在弹窗打开时调用，元素由弹窗 HTML 提供 |
| `sandbox*.js` 的 `fetch` | 无 `.catch` | 只是包装函数，调用方有处理 |
| 多处 `dup-listener` | 同名变量重复绑定 | 多是不同函数作用域里的同名局部变量 |
