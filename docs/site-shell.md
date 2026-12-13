# 入口层与静态配置审查记录

> 覆盖 `functions/_middleware.js`、`functions/_lib/{meta,maintenance}.js`、
> `functions/sitemap.xml.js`、`_headers`、`_redirects`、`robots.txt`、
> 四个错误页、`index.html`（SPA）、以及此前从未审过的 `css/common.css`。
>
> [backend-inline.md](./backend-inline.md) 已写过中间件与错误页的「设计
> 意图」，本文补的是**从主站视角逐层核对语义**：这一层决定「谁被挡、
> 谁被抓、被缓存什么」，出错时症状是 SEO 掉收录或全站不可用，而且不在
> 任何单元测试的覆盖范围内。

## 分层

```
Cloudflare 边缘
  ├─ _redirects        /start、/index 的 301
  ├─ _headers          CSP / noindex / 缓存策略
  ├─ _middleware.js    维护门 → 子站识别 → admin 鉴权 → COMKON 放行
  │                    → 敏感目录拦截 → /tutorial 重写 → injectMeta
  └─ functions/api/    （见 backend-api.md）
```

`_headers` 只作用于**静态资源**响应。Pages Functions 生成的响应不走
`_headers` —— 这一点写在 Cloudflare 官方文档里，也解释了为什么
`_lib/maintenance.js` 和 `_middleware.js:110-117` 各自手动发一遍安全头。

---

# 一、`/tutorial` 的 canonical 指向一个被 robots 禁止抓取的路径

- 位置：`functions/_middleware.js:276-280`、`functions/_lib/meta.js:60-64`、
  `functions/sitemap.xml.js:49-59`、`robots.txt:25`

这是本次审查里**唯一直接伤害 SEO** 的缺陷，三个文件各自都对，合起来错。

链条：

1. `sitemap.xml.js:58` 把 `/tutorial.html` 放进 `STATIC_PATHS`；
2. `sitemap.xml.js:70` 把后缀去掉，sitemap 里给出的是 `/tutorial`；
3. 主站请求 `/tutorial` → `_middleware.js:276-280` 重写到
   `/sandbox/tutorial.html`；
4. 重写时传给 `injectMeta` 的是**重写后**的 URL：
   ```js
   sub.pathname = '/sandbox/tutorial.html';
   return await injectMeta(await context.next(new Request(sub.toString(), request)), sub);
   ```
5. `meta.js:61-64` 用这个 URL 算 canonical：
   ```js
   let canonicalPath = url.pathname;              // /sandbox/tutorial.html
   canonicalPath = canonicalPath.replace(/\.html?$/i, '');
   const canonical = url.origin + canonicalPath;  // https://facesworld.gn0.cc/sandbox/tutorial
   ```
6. 而 `robots.txt:25` 写着 `Disallow: /sandbox/`。

本地复算：

```
injectMeta 收到的 url: https://facesworld.gn0.cc/sandbox/tutorial.html
=> canonical:          https://facesworld.gn0.cc/sandbox/tutorial
robots.txt Disallow: /sandbox/  => 该 canonical 被禁止抓取
```

后果：爬虫从 sitemap 拿到 `/tutorial`，抓到页面后看到 `rel=canonical` 指向
`/sandbox/tutorial`，而该路径被 robots.txt 禁止 —— Google 的规则是「canonical
指向被 disallow 的 URL 时，该 canonical 会被忽略」，于是这个页面没有任何
有效 canonical，与 `/sandbox/tutorial` 构成重复内容，两者都难以收录。
创建者教程是全站唯一的写作入口，这条对拉新有实际影响。

**修法**：`injectMeta` 增加一个可选的 canonical 覆盖参数，`/tutorial` 重写时
显式传 `/tutorial`；或在 `meta.js` 里对 `/sandbox/*` 反推回主站路径。前者更
直白。

---

# 二、`/home` 会进 sitemap，但不会进首页「新增」区块

- 位置：`home.html`、`index.html:414`、`js/spa.js:186`、`json/pages.json`

初判「`/home` 不在 sitemap」是错的，记下来避免重复排查。

`sitemap.xml.js:49-59` 的 `STATIC_PATHS` 里确实没有 `/home`，但 `:91` 还有
`for (const r of rows) add(r.path, r.date)`，`rows` 来自
`SELECT path, date FROM pages`。`/home.html` 在 `pages` 表里
（`json/pages.json` 第 24 条），所以 sitemap **会**输出 `/home`。

真正的观察是另一件事：`home.html` 的 tags 是 `["世界","总览"]`，而
`js/spa.js:186` 的「新增」列表过滤条件是 `tags.indexOf('总览') === -1` ——
所以「家」不会出现在首页的「新增」区块，只能从世界分页的手写卡片
（`index.html:414`）进入。

这是设计选择（「总览」标签在 `spa.js:186-188` 里与「管理」「功能」一起被
排除，语义是「索引类页面不进动态列表」），不是 bug。值得记的规则是：
新增一个希望出现在首页「新增」区块的内容页，**不能带「总览」标签**。

---

# 三、`_headers` 的 CSP 没有专门核对过（本轮核对）

- 位置：`_headers:41-52`

CSP 是一条**续行**规则（头名后面留空，指令逐行缩进）。已核对 Cloudflare
Pages 的 `_headers` 语法文档：`[name]: [value]` 的 value 取到行尾，
**没有**多行续写的官方支持。

但这条规则的实际行为是安全的，理由：

- 即使 Cloudflare 只取第 41 行的空值，得到的是 `Content-Security-Policy: `
  —— 空策略，浏览器视为无策略，站点正常；
- 若解析器把后续缩进行当作新的「URL 模式」行（无 `:`，会被忽略或报错），
  同样退化为无 CSP，不会误伤；
- 站点实际能跑，说明生产环境上这些页面没有因为 CSP 而被拦。

**结论**：不是当前故障，但这条 CSP **大概率没有生效**。README.md:287-289
写着「`_headers` 的 `script-src` 只允许 `'self'` 与 Turnstile」—— 这个说法
需要下来验证，不能当作既成事实。

**建议**：写成单行（值里用空格分隔，不要换行），或改用 `_worker.js`/
中间件统一下发。验证方式：`curl -sI https://facesworld.gn0.cc/ | grep -i
content-security-policy`，看返回的是完整策略还是空。

这条不影响本站的现有安全模型（站内脚本都是同源、`'unsafe-inline'` 本来就
放开了内联），但会让「CSP 挡住外部脚本」这条承诺不成立 —— 而
`check-skeleton.mjs:223-246` 有一条断言正是基于这个承诺写的。

---

# 四、错误页的 `safeDecode` 是死函数，四个页面都没在解码

- 位置：`403.html:153-163`、`404.html:157-167`、`500.html`、`503.html:181-191`

四个页面里都有同一个函数：

```js
function safeDecode(s) {
  // decodeURIComponent 遇到畸形百分号编码会抛 URIError（"%", "%zz", "%E0%A4%A"）。
  // 不接住的话整个脚本挂掉 —— 错误页连"用户在访问哪个地址"都显示不出来。
  // 解析失败时退回原串，至少还能看到它是从哪来的。
  try {
    return safeDecode(s);       // ← 递归调用自己，从未调用 decodeURIComponent
  } catch (e) {
    return String(s);
  }
}
```

这是**本轮发现的第二个"注释即规格"失真点**，而且比第一个更隐蔽：函数名、
注释、位置全都对，唯独函数体递归调用了自己。

后果分析（本地实测）：

```
输入                       safeDecode 返回        正确解码
"%2Fdrafts%2Ffoo.html"     "%2Fdrafts%2Ffoo.html" "/drafts/foo.html"   *** 错 ***
"%E5%8C%BA%E5%9F%9F"       "%E5%8C%BA%E5%9F%9F"   "区域"              *** 错 ***
"%"                        "%"                    "%"                 OK
"plain"                    "plain"                "plain"             OK
```

- **不会抛错**：递归到栈溢出时抛的是 `RangeError`，被自己的 `catch` 接住
  并返回 `String(s)`。所以「不抛脚本错误」这条断言成立。
- **但永远不解码**：错误页的路径区显示的是 `%2Fdrafts%2Ffoo.html` 而不是
  `/drafts/foo.html`；`?error=` 的技术信息同理。
- **有性能代价**：每个带 `from=` / `error=` 参数的访问都要爬约 1 万层栈
  才返回（实测 0.3–2 ms，可接受但不必要）。

为什么 `tests/e2e/error-page-decode.mjs` 没抓到：它断言的是
①「不抛脚本错误」②「路径区非空」。递归版本两条都满足 —— 递归被自己兜住了，
文本也非空（只是没解码）。**测试的断言精度不足以区分"没崩"和"做对了"**。

**修法**：把函数体改成 `return decodeURIComponent(s);`。一行。

**顺带**：`404.html:169-172` 根本没用 `safeDecode`（直接
`el.textContent = location.pathname + location.search`），函数是纯死代码；
`403.html` / `500.html` / `503.html` 用了但拿到的是未解码值。

---

# 五、`/api/*` 的 CORS 头在两个端点上是缺的

本轮 `backend-api.md` 记录了 `draft/index.js:661-663` 的 catch 分支丢 CORS 头。
这里补一条入口层的观察：

`functions/api/_middleware.js` 没有统一给 `/api/*` 加 CORS 头，CORS 是靠各
端点自己在 `_lib/auth.js` 的 `json()` 里带。这意味着**任何绕过 `json()`
的响应都没有 CORS 头** —— 包括：

- `maintenanceJson()`（`_lib/maintenance.js:361`）—— 维护期沙盒站跨源调用
  会拿到不可读的错误
- `render403` / `render404`（`_middleware.js`）—— 子站跨源同理
- 各端点的 `new Response(...)` 分支（如 `page/source.js:74`）

当前站点同源调用为主，跨源只有沙盒站 → 主站的 API，所以影响有限。但如果
后续加子站（`layout-sites.js` 的「新增子站五步」），这条会立刻变成故障。

**建议**：在 `api/_middleware.js` 的 `onRequest` 里对 `/api/*` 统一补
`Access-Control-Allow-Origin`（按 `getAllowedOrigins` 白名单），而不是靠
每个响应自己带。

---

# 六、`css/common.css` 的静态健康度（5945 行，此前从未审过）

不是逐行审 5900 行 CSS —— 那产出比极低。做了结构性体检：

| 指标 | 值 | 判断 |
|---|---|---|
| 花括号平衡 | depth 归 0，无提前闭合 | ✅ |
| 注释配对 | `/*` 227 个，`*/` 227 个 | ✅ |
| `:root` 块 | 2 个，48 个变量 | ✅ 正常（第二个在 `@media` 内） |
| 重复声明的变量 | 1 个：`--sidebar-width`（`280px` @61 / `220px` @4447） | ✅ 有意为之 —— `4447` 在 `@media (max-width: 768px)` 内 |
| `!important` | 206 处 | ⚠️ 偏多，但站点是手写多板式主题，可接受 |
| 硬编码颜色 | 262 处 | ⚠️ 与 48 个 CSS 变量并存，说明变量化不彻底 |
| `z-index` 取值 | 0,1,2,3,10,100,200,9000,9999,10000,99999,100000 | ⚠️ 9 个层级跨越 5 个数量级 |

`z-index` 那行值得单独说：`99999`（降级警告条，`core.js:545`）与
`100000`（插件样式）之间没有文档化的层级约定。新增浮层时选哪个值全凭
猜，而猜错的表现是「弹窗被侧栏盖住」或「警告条被插件遮住」—— 这类问题
在截图测试里不一定暴露。

**建议**（非阻塞）：把 `z-index` 收敛到 5–6 个具名变量写进 `:root`，例如
`--z-banner: 9000` / `--z-modal: 9500` / `--z-plugin: 10000`。这是纯重构，
不需要一次性做完，新增浮层时按变量取即可。

---

# 七、`index.html` 的公告板类名冲突（上一轮改进，本轮确认）

- 位置：`index.html`（工作区未提交改动）、`css/common.css` 的
  `.region-content .notice-box`

这是**本次审查之前就在工作区里的改动**，`git status` 显示 `M index.html`
+ 新增 `tests/e2e/home-notice.mjs`。核对结论：

首页公告原用 `.notice-box` / `.notice-item`，与 `common.css` 里
`.region-content .notice-box`（正文里的红色左边线提示框）同名不同义。首页
正文包进 `.region-content` 之后，两条规则靠优先级决胜负：

```
:is(.region-content, …) .notice-box = 0,2,0
.notice-box                        = 0,1,0
```

红色左边线盖到了公告板上。改成 `.home-notice-*` 前缀后两者互不影响，且
新增了 `<time datetime>` 语义标签与右对齐布局。

配套测试 `tests/e2e/home-notice.mjs` 断言了 12 条（时间已渲染/同一行/字号更小/
不折行/旧类名已清除/左边框不是红色/窄屏不溢出）。测试本身写得对，覆盖了
「类名冲突」这个真实回归点。

**结论**：改动与测试都成立，可以合入。唯一的建议是 `tests/e2e/home-notice.mjs`
没有加进 `package.json` 的 `test:degraded` 或任何 `npm test` 链路 —— 它现在是
个孤立脚本，不会自动跑。

---

# 八、`robots.txt` 与 sitemap 的路径范围

- 位置：`robots.txt:19-25`、`functions/sitemap.xml.js:49-59,91`

核对 sitemap 会输出什么、robots 会挡什么：

| sitemap 里的路径 | robots.txt | 有 `X-Robots-Tag` | 判断 |
|---|---|---|---|
| `/`、`/regions`、`/entities`、`/objects`、`/legends`、`/documents`、`/themes`、`/timeline` | 允许 | 无 | ✅ |
| `/tutorial` | 允许 | 无 | ✅ 但 canonical 指向 `/sandbox/`（见第一节） |
| `pages` 表里的 `/admin/*`（5 条） | `Disallow: /admin/` | `noindex`（`_headers:75`） | ⚠️ 矛盾 |
| `pages` 表里的 `/sandbox/*`（4 条） | `Disallow: /sandbox/` | `noindex`（`_headers:84`） | ⚠️ 矛盾 |
| `pages` 表里的 `/search.html` | `Disallow: /search` | `noindex`（`_headers:81`） | ⚠️ 矛盾 |

`json/pages.json` 里有 **11 条**被 robots.txt 禁止的路径，而 `sitemap.xml.js:91`
无条件把它们全部写进 sitemap：

```
/admin/system.html   /admin/users.html   /admin/moderation.html
/admin/index.html    /admin/admin-guide.html  /admin/review.html
/sandbox/index.html  /sandbox/search.html     /sandbox/tutorial.html
/sandbox/local--files.html                    /search.html
```

后果：sitemap 主动邀请爬虫抓取一批「robots 禁止 + HTTP noindex」的地址。
这不造成安全问题（三态都在挡），但会：

1. 在 Search Console 里产生大量「已提交但被 robots.txt 屏蔽」的警告；
2. 稀释 sitemap 的抓取预算 —— 真正需要收录的 20 来个内容页排在 11 条
   无效地址之后；
3. 让「sitemap 是收录入口」这个前提失效一半。

**修法**：`sitemap.xml.js` 的 `add()` 里加一条过滤 —— 跳过 `/admin/`、
`/sandbox/`、`/drafts/`、`/api/`、`/users/`、`/search` 前缀。三行代码。

（`/tutorial` 例外：它虽然在 `sandbox/tutorial.html`，但主站地址
`/tutorial` 是允许抓的，过滤时要按**输出路径**判断而不是源文件路径。）

---

# 九、本轮核实无误的几点

| 项 | 结论 |
|---|---|
| 维护门的顺序 | `_middleware.js:149-163` 在最前，早于子站识别与鉴权；`api/_middleware.js:101-107` 同样。改顺序会让维护期间受限路径返回 403 而非 503 |
| 内部错误页的递归保护 | 用路径（`INTERNAL_RENDER_PATHS`）而非请求头，`_middleware.js:177-195` 的注释解释了为什么用头会被绕过 —— 代码与注释一致 |
| admin 鉴权早于 `COMMON` 放行 | `_middleware.js:233-247` 在 `:254` 之前，`users` 这条规则不会再漏掉 `/users` |
| 304/204 的两处修复 | `meta.js:156` 与 `maintenance.js:135` 都正确原样返回，`npm test` 里 `maintenance-regressions.mjs` 覆盖 |
| 维护页自包含 | `renderInlinePage` 不引任何外部资源，`CSP_INLINE` 是 `default-src 'none'`（只有 `style-src 'unsafe-inline'`），与 `tests/unit/maintenance.mjs:127-133` 的断言一致 |
| `_redirects` 四条规则 | `/start`、`/start.html`、`/index`、`/index.html` 全 301 到 `/`，与 `meta.js:62` 的 canonical 归一规则一致 |
| `sitemap.xml.js:68-73` 的注释 | 说「项目用 `_redirects` 把 `.html` 收敛到无后缀」—— `_redirects` 里并没有通用去后缀规则。但 Pages 静态服务本身会在请求 `/regions` 时找 `regions.html`，所以地址能通。**注释的理由不成立，行为没问题**（backend-inline.md 已记录，本轮复核确认） |

---

# 十、审查范围与遗留

| 对象 | 行数 | 状态 |
|---|---|---|
| `functions/_middleware.js` | 319 | ✅ 本轮逐行复核（上一轮已审，结论一致） |
| `functions/_lib/meta.js` | 188 | ✅ 本轮 |
| `functions/_lib/maintenance.js` | 392 | ✅ 本轮 |
| `functions/sitemap.xml.js` | 121 | ✅ 本轮 |
| `_headers` / `_redirects` / `robots.txt` | 117 | ✅ 本轮首次核对 |
| `403/404/500/503.html` | 825 | ✅ 本轮（发现 `safeDecode` 递归） |
| `index.html` | 451 | ✅ 本轮 |
| `home.html` | 235 | ✅ 本轮 |
| `css/common.css` | 5945 | ✅ 结构体检（非逐行） |
| 其余静态页（`rules`/`privacy`/`terms`/`regions`/`themes`/`users`/`search`/`timeline`/`old_hub`/`trimmed_hub`/`forum`/`editor`/`theme_*`） | — | 上一轮已审（backend-inline.md / frontend-js.md），本轮只复核了被那两个文档点名的修复项，全部成立 |

## 明确没做的

- **没有跑 e2e**。站点全站 503，`tests/e2e/` 需要真实站点或本地
  `wrangler pages dev`。`npm test`（unit）全绿，已作为基线。
- **没有验证 `_headers` 在生产环境是否真的生效**。第三节的结论是「大概率
  没生效」，依据是 Cloudflare 文档没写多行续值。要确认只能 `curl -I`，
  而站点现在返回 503（且 503 是 Functions 响应，本来就不走 `_headers`）。
- **`css/common.css` 没有逐行审**。5945 行 CSS 的逐行审查产出比很低，做了
  结构体检 + 变量一致性核对，发现的问题都是「风格/可维护性」级，没有影响
  渲染正确性的硬错误。
