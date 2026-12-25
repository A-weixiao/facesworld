# 内联脚本与 Functions 说明

> 本文覆盖两类容易被遗漏的代码：
>
> 1. **页面内联脚本** —— 30 个 HTML 里的 34 段 `<script>`（约 2100 行）
> 2. **`functions/` 下非 `api/` 的文件** —— 根中间件、API 中间件、
>    `sitemap.xml.js`、`users/[uid].js`
>
> `_lib/` 见 [backend-lib.md](./backend-lib.md)；`js/` 见
> [frontend-js.md](./frontend-js.md)。

## 为什么内联脚本值得单独审

它们不经过打包、不被 lint 覆盖、没有模块系统，出问题时表现是**整段脚本
静默失效**：HTML 照常渲染，只是按钮没反应、列表空白。而 `check-skeleton`
之类的结构检查看不出这类问题。

本轮发现的两个真实缺陷都属这一类。

---

# 一、Functions（`api/` 之外）

## `_middleware.js` — 319 行

**职责**：全站路由的根中间件。按 Host 识别主站/子站，处理维护开关、
公共资源放行、敏感目录拦截、内部错误页。

**调用链**：`onRequest` → 维护门 → `handleRequest`（原主体）。

**关键约束**（代码里有详细注释）：

| 约束 | 原因 |
|---|---|
| 内部错误页用**路径**判断递归，不用请求头 | 请求头客户端可伪造，伪造后可跳过全部访问控制 |
| admin 子站鉴权早于 `COMMON` 放行 | 否则 `/users` 命中公共白名单，绕过鉴权 |
| 维护门在最前面 | 晚于鉴权的话，维护期间受限路径会返回 403 而非 503 |

**几个不直观的地方**：

- `COMMON` 正则里的 `users(\/|$)` 本意是放行主站用户主页
  `/users/<名字>`，但它在 admin 子站也命中 `/users` —— 这就是上一轮修的
  鉴权绕过。现在 admin 鉴权已提前。
- `/tutorial` 在主站重写到 `sandbox/tutorial.html`，因为四个入口
  （侧栏、新用户欢迎消息、sitemap、沙盒落地页）都写的是 `/tutorial`，
  而文件只在沙盒目录下。

## `api/_middleware.js` — 172 行

**职责**：`/api/*` 的横切逻辑。维护门（JSON 版；回环主机 `localhost` / `127.0.0.1` / `[::1]` 豁免，见 `maintenance.js`）、CSRF 同源校验、
禁言/封禁/未绑邮箱的梯度拦截。

**设计要点**：

- **维护门在读写判断之前**：维护期间连 GET 也不该放行，否则界面会看到
  “页面 503 但接口正常”的自相矛盾状态。
- **CSRF 只校验带 `Origin` 的请求**：浏览器发起的跨站写请求必然带
  `Origin`；`curl`/服务端调用不带，但那些不受浏览器 CSRF 影响。
- **账号管理类路径在封禁时也放行**（`ACCOUNT_PATHS`）：保证被处罚的用户
  能改密码、解绑、注销 —— “被惩罚即不得离开”不合理。

## `sitemap.xml.js` — 121 行

**职责**：动态生成 `sitemap.xml`，页面列表来自 D1。

**缓存**：写 `Cache-Control: max-age=3600` 让边缘缓存，同时用
`caches.default` 手动缓存（键固定为 `/sitemap.xml`，忽略查询串）。

**两个已知问题（本轮未改，记录在此）**：

1. **`.html` 去后缀的注释与事实不符**。第 70 行把 `.html` 去掉，注释说
   “项目用 `_redirects` 把 `.html` 收敛到无后缀地址”。但 `_redirects` 里
   只有 `/start` 与 `/index` 两条规则，没有通用去后缀。
   Cloudflare Pages 的静态服务本身会在请求 `/regions` 时找
   `regions.html`，所以实际能访问 —— 但注释给出的理由不成立。
2. **`/tutorial.html` 在根目录不存在**。它靠 `_middleware.js` 的重写
   才可达。把这种“靠重写兜底”的地址放进 sitemap 不够干净，但现在能通。

## `users/[uid].js` — 763 行

> 文件名里的 `[uid]` 是动态路由占位符，`[uid]` 与 `[username]` 匹配的 URL
> 集合完全相同 —— 改名不影响路由，只是让占位符名与**规范地址**（`/users/<数字>`）
> 一致。取参数处必须同步为 `context.params.uid`，取错会让所有用户主页 404。

**职责**：服务端渲染用户主页。

**内联脚本只有 17 行**：把 `userPageData` 序列化进 `window.fw`，供
`js/user-page.js` 读取。

**转义方式**：`JSON.stringify(...).replace(/</g, '\\u003c')`。

本轮验证了这是**安全的**：

| 攻击面 | 结果 |
|---|---|
| `</script><script>alert(1)</script>` | 无法闭合（`<` 已被转义），按文本保留 |
| `<!--` / `-->` | `<` 转义后无法构成注释 |
| U+2028 / U+2029 | ES2019 起是合法字符串字符，不会断行 |

用真实浏览器跑过三种场景（正常 bio / U+2028 / `</script>` payload），
全部符合预期，没有 XSS、没有白屏。

---

# 二、内联脚本逐页说明

34 段脚本，按页面分组。只列**有逻辑的**页面；纯占位页面（`random-*.html`
的 3 行调用）合并说明。

## 错误页：`403` / `404` / `500` / `503.html`

**作用**：显示用户尝试访问的路径，绑定返回/重试按钮。`500` 与 `503`
额外支持 `?error=` 展开技术信息。

**本轮修复**：四页都对 `from=` 与 `error=` 参数调 `decodeURIComponent`，
**没有 try/catch**。畸形编码（`%`、`%zz`、`%E0%A4%A`）会让脚本抛
`URIError`，后果是路径区空白、按钮绑不上 —— **错误页自己坏了**。

这与 `_lib/maintenance.js` 的 `hasBypass`、`_lib/auth.js` 的 `getCookie`
是同一类缺陷的**第三次复发**。现在统一用 `safeDecode()`：解析失败退回
原串，至少还能看到它是从哪来的。

验证：`tests/e2e/error-page-decode.mjs` 对三页 × 四种畸形编码断言
“不抛错且路径区非空”。

## `forum.html` — 751 行（最大的内联脚本）

**作用**：评论区的全部交互。加载/渲染评论树、发表、回复、删除、点赞、
举报、图片上传、职员帖模板、锚点定位、头像与边框对齐。

**关键实现**：

| 功能 | 细节 |
|---|---|
| 评论树 | `parentId` 建 `childMap`，顶层按时间倒序、子层正序 |
| 回复 | 点「回复」记住 `replyTo`，提交时带 `parentId` |
| 删除 | 先算整棵子树（`toRemove` 循环展开），再本地过滤 |
| 点赞 | 乐观更新 + 失败 `rollback()`，`dataset.pending` 防连点 |
| 职员帖 | 选 1 填警告模板、选 2 填锁帖模板；锁帖要求先选回复目标 |
| 锚点 | `scrollToHashComment` 轮询 8 秒等评论渲染出来 |

**本轮验证**：`staffBtn` 的事件处理器注册在第 46 行，而它引用的
`replyTo` / `comments` 在第 83/86 行才 `let` 声明。看起来像 TDZ 风险，
实测**安全** —— IIFE 同步执行完，用户点击必然发生在所有声明之后。

三种路径都用真实浏览器跑过（选 1 / 选 2 无目标 / 选 2 有目标），无脚本错误。

## `sandbox/index.html` — 87 行

**作用**：沙盒站主页。未登录显示登录提示；登录后拉到个人统计与最近草稿。

**质量**：转义做得很细 —— 标题走 `fw.util.stripHtmlStrict`，其余全 `esc`。
`authorHtml` 刻意不转义，因为 `fw.displayNameById()` 返回的是带角色标签的
HTML（该函数内部已转义用户名）。

## `search.html` — 182 行

**作用**：页面搜索。两套逻辑并存：

- `search()` —— 本地过滤 `allPages`，支持标签包含/排除（`not:` 前缀）、
  四种排序
- `input` 事件 —— 请求 `/api/search`（服务端全文搜索）

**本轮修复**：`/api/search` 那条路径的 `setTimeout(async () => {...})`
**没有任何 catch**。这是 `setTimeout` 里的 async 函数，异常只会变成
unhandledrejection —— 控制台有，页面上没有。接口挂掉时用户看到的是上一次
的结果，会以为搜索没生效。

现在先判 `r.ok` 再解析（5xx 时响应体可能是 HTML，`res.json()` 抛
`Unexpected token '<'`，那句话对用户毫无意义），失败时显示
「搜索失败：服务器返回 500」。

**注意**：两条路径共用 `render()`，但服务端结果不带 `textTitle`。
`sortPages()` 依赖 `textTitle`，不过它只在 `search()` 里调用，
服务端路径直接 `render()`，所以不会崩 —— 这是**碰巧安全**，不是设计。

## `admin/users.html` — 191 行

上一轮已重写（见 README 的修复记录）。本轮确认语法与行为正常。

## `themes.html` / `timeline.html` / `users.html` / `old_hub.html` / `trimmed_hub.html`

五个页面的结构类似：`fetch` → 渲染列表。**本轮统一补了 `r.ok` 检查**。

原因：接口 5xx 时若响应体是合法 JSON（本站 API 全是），`r.json()` 会
成功，`data.xxx` 为 undefined，页面渲染成「暂无数据」或空列表 ——
用户会以为“站点真的没有内容”，而不是“接口挂了”。

`timeline.html` 还有一个更实际的后果：索引拉不到时 `ALL_PAGES` 为空，
用户点「前往」看到「未找到「X年」对应的页面」，会以为是年份输错了。

## `regions.html` / `documents.html` / `entities.html` / `objects.html` / `legends.html`

五行以内的调用，只是把分组配置传给 `fw.initListPage()`。无逻辑。

## `random-*.html`（6 个）

各一行：`window.fw.randomRedirect('区域', 'randomStatus')`。
逻辑在 `js/content.js`（已审）。

## `sandbox/tutorial.html` — 52 行

创作者教程里的交互演示：alert / confirm / prompt / 自定义弹窗四个按钮。
全部对固定元素操作，无外部输入。

## `editor.html` — 26 行

接收 `?path=`，显示交接路径并提供复制按钮。用 `textContent` 而非
`innerHTML`，无 XSS 面。

## 其余（`admin/index`、`admin/moderation`、`admin/system`、`403/404/500/503`）

见上文各节。

---

# 三、本轮修掉的问题

| 文件 | 问题 | 影响 |
|---|---|---|
| `403/500/503.html` | `decodeURIComponent` 无 try/catch | 畸形编码下错误页自己崩，路径区空白 |
| `search.html` | `/api/search` 的 async 回调无 catch | 接口失败时静默保留旧结果 |
| `admin/index.html` | `e.message` 直接拼进 `innerHTML` | XSS（需 API 配合返回 HTML 错误文本） |
| `admin/moderation.html` | 同上 | 同上 |
| `admin/system.html` | 同上 | 同上 |
| `admin/moderation.html` | 不判 `r.ok`，5xx 静默显示空列表 | 审核员以为没人提交 |
| `users.html` | 不判 `r.ok` | 接口挂了显示「没有匹配的用户」 |
| `themes.html` | 不判 `r.ok` | 显示「暂无板式」 |
| `timeline.html` | 不判 `r.ok` | 显示「未找到 X 年」，误导为输入错误 |
| `old_hub.html` / `trimmed_hub.html` | 不判 `r.ok` | 显示「暂无归档页面」 |

# 四、验证方式

| 测试 | 覆盖 |
|---|---|
| `tests/unit/inline-syntax.mjs` | 34 段内联脚本逐段 `node --check` |
| `tests/e2e/error-page-decode.mjs` | 3 页 × 4 种畸形编码，断言不抛错且路径非空 |
| `tests/e2e/admin-error-escape.mjs` | 3 个管理页，让接口返回含 HTML 的错误，断言不执行且仍可读 |
| `tests/e2e/search-two-paths.mjs` | 两条搜索路径共存不冲突 |
| `tests/e2e/search-fetch-failure.mjs` | `/api/search` 500 时有可见反馈 |

# 五、判断错的一处（记下来避免重复排查）

**误判：`search.html` 的两套逻辑会让 `sortPages` 抛 TypeError。**

我推断服务端搜索结果不带 `textTitle`，而 `compareTitle` 读
`a.textTitle.localeCompare(...)`，所以会崩。

实际测试**不崩**：`sortPages` 只在 `search()` 里调用，而 `/api/search`
那条路径直接调 `render()`，绕过了排序。

**教训**：读代码时“谁调用谁”要看完整调用图，不能只看数据形状。
