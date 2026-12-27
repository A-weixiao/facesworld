# Face's World 维基

一个可以自由创作的共笔世界观维基。中文界面，全站静态托管在 Cloudflare
Pages 上，数据存在 D1（SQLite），内容本身是 GitHub 仓库里的 HTML 文件。

---

## 它在做什么

站点不是「一个数据库驱动的 CMS」，而是**一个 GitHub 仓库的渲染外壳**：

```
GitHub 仓库（HTML / CSS / JS 文件）
        ↓  Cloudflare Pages 按路径直接分发静态文件
   浏览器访问 /regions.html
```

写页面 = 往仓库里加一个 HTML 文件。编辑页面 = 改那个文件。
`functions/` 下的 112 个 Cloudflare Functions 提供 API：登录、草稿、
评论、审核、搜索索引，它们最终都落到「改仓库文件」或「读写 D1」这两件事上。

这样做的好处是内容永远可导出、可 fork、可 diff。代价是并发写同一文件会
冲突，所以有乐观锁（`409`）与骨架区段机制。

---

## 目录结构

```
facesworld/
├── functions/                  Cloudflare Functions（112 个）
│   ├── _middleware.js          根中间件：子站路由、维护门、错误页
│   ├── _lib/                   服务端公共库（21 个）
│   │   ├── auth.js             会话、鉴权、Cookie
│   │   ├── github.js           GitHub App 认证 + Contents API
│   │   ├── maintenance.js      维护开关（分站：主站 / 子站）
│   │   ├── meta.js             og / canonical 注入
│   │   ├── page-rename.js      归档降级的级联下推
│   │   ├── search-index.js     pages_fts 全文索引
│   │   └── …
│   ├── api/                    88 个 API 端点
│   ├── users/[uid].js          用户主页（服务端渲染）
│   └── sitemap.xml.js          站点地图
│
├── js/                         前端脚本（34 个，见 docs/frontend-js.md）
│   ├── boot.js                 模块加载入口（document.write 同步插入）
│   ├── config.js               域名配置
│   ├── core.js                 基础设施：转义、Markdown、弹窗、下拉、评级卡
│   ├── account.js              账号系统与全站角色缓存
│   ├── layout.js               页头/侧栏/页脚注入、主题、侧栏折叠
│   ├── content.js              标签页、授权声明、灯箱、代码复制、更新轮询
│   ├── navigation.js           同源页面软导航与路由生命周期
│   ├── page-actions/           页面底部工具卡片的子模块（6 个）
│   └── vendor/                 第三方库（marked、DOMPurify）
│
├── css/
│   ├── common.css              全站样式（约 5900 行）
│   └── moonlight.css           板式：月之明
│
├── tests/
│   ├── unit/                   22 个离线自检（自带 mock，不碰生产）
│   └── e2e/                    20 个 Playwright（7 个规格 + 13 个脚本）
│
├── docs/
│   ├── frontend-js.md          前端 JS 逐文件说明
│   ├── backend-lib.md          后端 _lib 逐文件说明
│   ├── backend-api.md          87 个 /api 端点逐域审查记录
│   ├── backend-inline.md       Functions（api 之外）+ 页面内联脚本说明
│   ├── github-oauth.md         GitHub 登录配置与数据库迁移
│   ├── site-shell.md           入口层、静态配置、错误页、CSS 审查记录
│   ├── sandbox-ui.md           沙盒站现状：像素与文案级说明
│   ├── sandbox-functions.md    沙盒站功能说明（生命周期、契约、边界）
│   ├── sandbox-creator-flow.md 创作者完整流程：从进入沙盒站到内容上线
│   └── admin-functions.md      职员站功能说明（审核流程、权限矩阵、处分体系）
│
├── json/                       数据库镜像（pages.json、drafts.json 等）
├── local--files/               站内图片与附件
├── sandbox/                    沙盒站页面
├── download/                   下载站页面
├── admin/                      职员站页面
├── sql/                        数据库建表脚本
├── fonts/                      自托管字体
│
├── _headers                    HTTP 头（CSP、缓存、noindex 范围）
├── _redirects                  重定向
├── robots.txt                  爬虫规则
├── wrangler.toml               D1 / KV / AI 绑定
└── package.json                自测脚本入口
```

---

## 站点结构

### 四个子站

| 站点 | 域名 | 内容 |
|---|---|---|
| 主站 | `facesworld.gn0.cc` | 全部正式页面 |
| 沙盒站 | `sandbox.facesworld.gn0.cc` | 草稿、创作者教程、站内图片 |
| 下载站 | `download.facesworld.gn0.cc` | 资源与插件 |
| 职员站 | `admin.facesworld.gn0.cc` | 审核工作台、用户管理（需管理员） |

子站由 `functions/_middleware.js` 按 `Host` 头识别。同一份代码部署一次，
按域名走不同路由与鉴权。

### 页面骨架

每个页面是一份完整 HTML，用四个（或六个）标记划出可编辑区段：

```html
<!-- STYLE_START -->   …   <!-- STYLE_END -->     页面级 CSS
<!-- EDIT_START -->    …   <!-- EDIT_END -->      正文
<!-- SCRIPT_START -->  …   <!-- SCRIPT_END -->    页面级 JS（可选）
```

标记以外（`<head>`、侧栏、页脚）由站点模板定义。保存时**只提交区段**，
绝不整篇覆盖；服务端对带标记的文件也会拒绝整篇写入。

这条约束是双向的，两端都守住才成立：

- 编辑器（桌面端 / VS Code 插件）只发 `style` / `editable` / `script` 三个字段
- `functions/api/page/content.js` 检测到标记就只做局部合并

### 正文容器

所有页面统一用 `<div class="region-content">` 包正文 —— 它承载 30 多条排版
规则，缺了正文会退化成浏览器默认样式。两个板式预览页额外带
`showcase-content` 做专属微调。

`tests/unit/check-skeleton.mjs` 会断言这一点，新页面漏了会直接失败。

---

## 本地开发

### 前置

- Node.js 20+
- [Wrangler](https://developers.cloudflare.com/workers/wrangler/)（`npm i -g wrangler`）

### 起本地服务

```bash
npm install
npx wrangler pages dev . --d1 DB --kv EMAIL_KV
```

`wrangler.toml` 里已配好绑定，本地会创建一个空的 D1。要灌数据：

```bash
npx wrangler d1 execute facesworld --local --file=sql/schema.sql
```

> ⚠️ **`sql/schema.sql` 目前不在仓库里**。`sql/` 下只有 `style-plugin.sql`
> 一个增量迁移文件，全部建表语句都在仓库外（第 219 行的「表结构在 `sql/`
> 下」同样不成立）。这意味着 `tests/unit/` 里凡是依赖真实 schema 的断言都
> 只能用 mock，且 `_middleware`/端点里「缺列时怎么办」的容错分支无法被
> 验证。补一份完整的 `schema.sql` 进仓库是待办项 ——
> 详见 [docs/backend-api.md](docs/backend-api.md) 文末。

### 环境变量

生产环境在 Cloudflare Pages 的项目设置里配。本地用 `.dev.vars`（已忽略）：

```
BASE_DOMAIN=facesworld.gn0.cc
GITHUB_APP_ID=...
GITHUB_PRIVATE_KEY=...
RESEND_API_KEY=...
SESSION_SECRET=...
TURNSTILE_SECRET=...
```

`MAINTENANCE_MODE` 与 `MAINTENANCE_BYPASS` 见下文「维护模式」。

---

## 测试

```bash
npm test          # 全部 unit 测试（约 2 分钟，离线）
npm run test:build        # 构建前置检查（112 个函数能否打包）
npm run test:skeleton     # 全站 HTML 骨架一致性
npm run test:degraded     # 接口全挂时的降级表现（需 Edge）
npm run test:pages        # 44 个页面真浏览器跑一遍
```

### 两层测试

| | `tests/unit/` | `tests/e2e/` |
|---|---|---|
| 运行 | `npm test`（仓库根） | `cd tests && npm test` |
| 依赖 | 无（自带 mock） | Playwright + 真实站点 |
| 会写数据 | 不会 | `@write` 标记的会 |
| 速度 | 全部约 2 分钟 | 2–3 分钟 |

`unit/` 的脚本都从 `__dirname` 推算仓库根，换机器、换目录都能跑。

### 最容易漏的两类回归

**构建失败**。Pages 构建失败时会保留上一个成功部署，站点看起来完全正常，
只是新提交全都不生效。`npm run test:build` 用真实 esbuild 跑一遍 112 个入口，
就是为了让这种失败在本地暴露，而不是等你发现线上三天没更新。

**静默降级**。接口挂掉时如果页面只是空白，用户不知道是「没有数据」还是
「坏了」。`test:degraded` 断言每个页面在 API 全挂时仍有可见内容与状态提示。

---

## 部署

推送到 `main` 即触发 Cloudflare Pages 自动构建：

```
git push origin main
   ↓
Cloudflare Pages 拉取仓库
   ↓
wrangler 打包 functions/（112 个入口）
   ↓
分发静态文件 + 注册 Functions
```

构建日志在 Cloudflare 后台的 Deployments 页面。**构建失败时旧版本继续服务** ——
这是最容易误判的情况，改动没生效时先看构建日志，不要先怀疑缓存。

### 数据库

`wrangler.toml` 绑定了一个 D1 库。`sql/` 下目前只有 `style-plugin.sql`
一个增量迁移，**建表语句不在仓库里**（见上文「本地开发」的说明）。
数据每天自动备份到 `backups/`（见 `.github/workflows/`）。

---

## 维护模式

站点可以整体切到 503，也可以**分站开关**。实现在
`functions/_lib/maintenance.js`，由根中间件与 API 中间件各调一次。

### 三档开关

```js
// functions/_lib/maintenance.js
const MAINTENANCE_SITES = {
  all: false,    // 全站（主站 + 四个子站）都挡。终极大闸
  main: false,   // 只挡主站
  sandbox: false, download: true, admin: false, other: false, // 各子站单独档位
};
```

**当前状态**：仅下载站维护（含其 API）；主站、沙盒站、职员站和杂项站开放。

- 下载站的 503 页面与 API JSON 写明维护原因
- 其余站点按各自档位开放，主站读写不受职员站维护的只读限制
- **本机本地开发服务不受影响**：请求 URL 的主机名是回环地址（`localhost`、`127.0.0.1`、`[::1]`）时不进维护门、也不进只读判定，`npx wrangler pages dev . --d1 DB --kv EMAIL_KV` 起来以后照常看到本地改动（详见下文「本地开发服务不受维护门影响」）
- 下载站恢复时把 `download` 改回 `false`

账号管理类路径在只读态下单独放行：`ACCOUNT_PATHS`（在
`functions/_lib/account-paths.js`）命中则继续走后面的逻辑。所以「登录注册能进、
内容不能改」这一组合是成立的。

**两个中间件都要放行。** 根中间件的只读守卫排在 API 中间件之前，它先挡住
非 GET 请求的话，登录/注册的 POST 根本走不到 API 层。曾经只改了
`api/_middleware.js`，结果主站开着、点注册却毫无反应。

环境变量可以覆盖，按档位指定：

```
MAINTENANCE_MODE = download # 只挡下载站（当前线上用常量配置，不设此变量）
MAINTENANCE_MODE = main     # 只挡主站
MAINTENANCE_MODE = all      # 全站
MAINTENANCE_MODE = on       # 等同 all（旧写法，仍然有效）
MAINTENANCE_MODE = off      # 全关，忽略剩下的档位
```

无法识别的值（`yes`、`开`）一律回落到上面的常量，而不是「非 off 即开」——
写成 `yes` 不该把全站挂掉。改常量或环境变量都需要重新部署才生效。

### 子站维护期间，主站是只读的

这一点不看 `MAINTENANCE_SITES.main`，由 gate 逻辑单独判定
（`isReadOnlyBecauseSubsMaintenance`）：

| 请求 | 结果 |
|---|---|
| 主站 `GET` 页面 / 静态资源 / 读接口 | **200**，一切正常 |
| 主站 `/api/*` 的写操作（POST/PUT/DELETE/PATCH） | **403 + `readonly: true`** |
| 子站任意请求 | **503** |
| 带 `MAINTENANCE_BYPASS` 的请求 | 全部放行（站长要能改东西） |

为什么要有这条：主站此刻公开可读，而审核台（admin）与沙盒（sandbox）都关着。
如果主站还能写入，就会产生一批**已提交但没人能审**的内容 —— 草稿卡在队列里
作者看不到进度，改名/删除会去改正在整改的沙盒文件，评论写进 D1 却没有后台
可处理。降级成只读，语义正好是「已经在那里、没坏的东西可以看」。

只读态用 **403** 而不是 503：503 会让爬虫以为整站挂了，而此刻页面完全是好的；
403 与 `api/_middleware.js` 里禁言/封禁的临时拒绝语义一致，前端已有统一处理路径。
只读态的响应**不发 `Retry-After`** —— 那是因为整站不可用才发的。

### 为什么是 503

| 状态码 | 搜索引擎怎么理解 |
|---|---|
| 200 + 「维护中」页面 | 这是首页的真实内容，把维护页收进索引 |
| 403 | 永久禁止抓取（单条路径适用；`readonly` 只用在写操作上，爬虫不抓 POST） |
| 404 / 410 | 页面已永久删除，**直接掉出索引** |
| **503 + Retry-After** | 临时不可用，保留索引，稍后重试 |

配套发 `Retry-After: 3600` 与 `Cache-Control: no-store`。后者是必须的：
维护页一旦被缓存，站点恢复了用户还在看「维护中」。

### 自己进去

```
MAINTENANCE_BYPASS = 一串只有你知道的字符
```

然后访问一次 `?__fw_bypass=那串字符`，会种下 cookie，之后正常浏览。
**不配这个变量就完全无法绕过**——不给默认口令留口子。

### 维护页是自包含的

不引用任何外部文件：样式内联、无脚本、无 web 字体。原因是维护门挡的是
整站，`common.css`、`boot.js` 同样返回 503 —— 如果维护页依赖它们，页面会
变成裸 HTML。这条是实测出来的，不是设计洁癖。

### 本地开发服务不受维护门影响

```bash
npx wrangler pages dev . --d1 DB --kv EMAIL_KV   # 然后打开 http://localhost:8788 / http://127.0.0.1:8788
```

本地开发服务跑的是同一份 `functions`，以前全站维护（`all: true`）时本地页面与 `/api/*` 也会被挡成 503，
改本地页面只能靠猜。现在 `maintenanceGate` 与 `isReadOnlyBecauseAdminMaintenance` 对**回环主机**
（`localhost`、`127.0.0.1`、`[::1]`，只看请求 URL 的主机名，不看 Host / X-Forwarded-Host / 查询参数，
也不解析 DNS）直接放行：维护期间本地开发照常 200，能改能写；`localhost` 等回环主机也被两个中间件的
`detectSite` / `siteTypeOf` 按主站处理（原来 `[::1]` 会落入 unknown 导致 404）。
`*.pages.dev` 预览部署与任何生产域名（含 `sandbox.facesworld.gn0.cc`、`evil.localhost`、`localhost.evil.com`）
**不在此列**：照常 503、照常只读。规则由 `tests/unit/maintenance.mjs` 的回环用例与
`middleware-regression.mjs` 守着。

### `*.pages.dev` 跟着主站走

预览域名（`facesworld.pages.dev`、`<branch>.facesworld.pages.dev`）在
`detectSite` 里被归为**主站** —— 它们是同一份部署的入口。所以主站解除后
预览域名也恢复访问。这不构成泄漏：主站的 `MAIN_EXCLUDES`
（`/drafts`、`/admin`、`/sandbox`、`/download`、`/other`）仍然生效，
子站目录一律 403。`tests/unit/middleware-regression.mjs` 有断言守着这条。

---

## 安全

### 鉴权分层

| 层 | 位置 | 职责 |
|---|---|---|
| 会话 | `_lib/auth.js` | Cookie 解析、过期清理、用户对象 |
| CSRF | `api/_middleware.js` | 写操作校验 Origin |
| 处罚 | `api/_middleware.js` | 禁言/封禁/未绑邮箱的梯度限制 |
| 角色 | 各端点内 | `is_owner` / `is_admin` / 作者本人 |
| 站点 | 根中间件 | 职员站强制鉴权（早于公共资源放行） |

### 几条硬规则

- **请求头不可信**。内部错误页的递归保护用路径判断，不用请求头——用头会
  让任何人跳过全部访问控制。
- **上游错误不出网**。GitHub / D1 的错误文本里有仓库名、表名、列名，
  对外只给「做什么失败了 + 状态码」，原文进日志。
- **本机回环服务要令牌**。`/api/*` 与 `/__packs.json` 都要求每次启动随机
  生成的令牌，否则本机任意进程能借代理操作用户账号。
- **CSP 挡外部脚本**。`_headers` 的 `script-src` 只允许 `'self'` 与
  Turnstile。引用外站脚本会被浏览器直接拒绝（曾经有过一个 unpkg 引用，
  从未执行成功过）。

### noindex 的作用范围

`_headers` 只对 `/drafts/`、`/api/`、`/admin/`、`/users/`、`/search`、
`/sandbox/` 加 `X-Robots-Tag: noindex`。**不要给 `/*` 加**——`X-Robots-Tag`
优先级高于 `robots.txt`，那条规则会让整个 sitemap 失去意义。

---

## 内容创作

创作者教程在 [`sandbox/tutorial.html`](sandbox/tutorial.html)，主站
`/tutorial` 会重写过去。它讲了：

- 基础排版：文本格式、标题层级、列表、分隔线
- 写作组件：链接、图片块、评级卡、引用块、表格、标签页、折叠块
- 进阶：弹窗、草稿与审核流程、共同创作者、评论
- 高级：页面内写 CSS、常用 CSS 变量、常见效果
- 自定义板式：主题变量清单、创建与上线流程

编辑器（桌面应用 / VS Code 插件）里有组件库，可以直接插入这些片段。

---

## 相关仓库

| 仓库 | 内容 |
|---|---|
| **facesworld**（本仓库） | 站点 + API |
| [facesworld-pc](../facesworld-pc) | Windows 桌面应用（WebView2 + Monaco） |
| [facesworld-editor](../facesworld-editor) | VS Code 插件 |

桌面应用与插件共用同一套区段契约，任何一端改动 `style` / `editable` /
`script` 的字段语义都要同步另外两端。

---

## 已知限制

- **骨架锁定只锁四类行**：`<!DOCTYPE>`、`<html>`/`</html>`、标记行。
  `<head>` 里改 title、改侧栏、改页脚不会被拦，但保存时这些改动会被丢弃
  （只提交 `style`/`editable`）。这是当前行为，不是 bug。
- **改名后全文索引会短暂失准**：`renamePageInD1` 会同步 `pages_fts`，但它
  只重建路径与标题，正文要等下次保存才重新索引。
- **E2E 的 `@write` 测试会污染 git 历史**：每次跑会往仓库写 4–8 个 commit
  （建草稿、删草稿、提交审核、删页面）。本地开发用
  `--grep-invert @write` 只跑只读部分。
- **归档降级有两种前缀**：历史遗留的 `trimmed-` / `old-`，代码已统一到
  连字符形态，但仓库里可能还有旧的 `old_xxx` 文件。

---

## 许可

内容遵循 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.zh)，
代码部分见各仓库。
