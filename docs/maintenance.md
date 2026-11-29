# 维护模式（全站 503）

整改期间把整站切到 503，改完关掉。实现在 `functions/_lib/maintenance.js`，
由根中间件与 API 中间件各调一次。

## 现在是什么状态

**开着。** （`functions/_lib/maintenance.js` 里 `const MAINTENANCE = true;`）

部署之后全站——主站、三个子站、`*.pages.dev`、所有静态资源、所有 `/api/*`
——一律返回 503。**包括你自己**，除非配了绕过凭证（见下）。

## 为什么是 503

| 状态码 | 搜索引擎怎么理解 | 适合用来维护吗 |
|---|---|---|
| 200 + 「维护中」页面 | 这是首页的真实内容？把维护页收进索引 | ✗ 会污染搜索结果 |
| 403 | 这里永久禁止抓取 | ✗ 可能被删索引 |
| 404 / 410 | 页面已永久删除 | ✗ **直接掉出索引** |
| **503 + Retry-After** | 临时不可用，保留索引，稍后重试 | ✓ |

配套发了 `Retry-After: 3600`，爬虫按一小时来重试，不会反复打。
另外 `Cache-Control: no-store` 是必须的：维护页一旦被 CDN 或浏览器缓存，
整改结束后还会继续显示「维护中」，用户刷新也不一定管用。

## 怎么关掉

两种都行，`env` 优先：

```js
// 1. 改代码（会进版本库，但一行）
const MAINTENANCE = false;
```

```
# 2. 后台环境变量（Pages → Settings → Environment variables）
MAINTENANCE_MODE = off
```

注意 Cloudflare Pages 的环境变量是在**部署时**注入的，改完要重新部署才生效。
所以严格来说两条路都要部署一次。

## 维护期间自己怎么进去看

在后台加一个环境变量：

```
MAINTENANCE_BYPASS = 一串只有你知道的字符
```

然后访问：

```
https://facesworld.gn0.cc/?__fw_bypass=那串字符
```

会返回正常页面，同时种下一个 `fw_maint_bypass` cookie，之后正常浏览即可，
不用每次都带参数（有效期一天）。

**不配这个变量就完全无法绕过**，这是有意的：不给「默认口令」留口子。

## 维护期间 API 返回什么

`/api/*` 返回 JSON 而不是 HTML：

```json
{ "error": "站点正在维护，暂时无法处理请求，请稍后再试。", "maintenance": true, "retryAfter": 3600 }
```

调用方是编辑器和站内脚本，它们按 JSON 解析错误信息。给一段 HTML 过去，
界面上只会显示「JSON 解析失败」，用户看不懂在维护。

## 维护页为什么是自包含的

站里已有的 `500.html` 引用了 `/css/common.css` 和 `/js/boot.js`，是完整外壳。
维护页**不能**这么做：整改期间正在改的恰恰可能是 `common.css` / `boot.js`，
那时维护页自己会白屏或排版塌掉，而它偏偏是用户最先看到的页面。

所以维护页不引用任何外部资源——样式内联、无脚本、无 web 字体。
站里任何一部分坏掉，它都还能正常显示。浅色/深色跟随系统设置
（`prefers-color-scheme`），因为站点的 `data-theme` 是站点 JS 设的，
维护页没有那段 JS。

## 自测

```bash
node --test tests/unit/maintenance.mjs           # 开关语义、响应头、转义、绕过
node --test tests/unit/middleware-regression.mjs # 关掉时原有路由行为没变
```

`middleware-regression` 那套是为了防止「加开关把整站弄挂」：它断言关掉维护后
主站页面仍是 200、敏感目录仍是 403、子站重写仍正常。中间件被拆成
`onRequest` + `handleRequest` 两层，这类拆函数最容易出的错就是漏调一次
`next()`，表现是整站 404。

## 顺带发现的一个既有缺陷（未修）

admin 子站的 `/users`（无 `.html` 后缀）**未登录也能拿到 200**，
而 `/users.html`、`/review`、`/moderation` 等都正确返回 403。

根因在 `functions/_middleware.js` 的 `COMMON` 正则：

```js
users(\/|$)
```

本意是放行主站的用户主页 `/users/<名字>`，但 admin 子站上的 `/users`
也命中它，于是在第 2 步就 `next()` 了，走不到第 5 步的 admin 鉴权。

影响有限：泄露的是管理界面的静态外壳，页面里的用户数据全走 `/api/*`，
那些接口有独立鉴权。但「未登录能读到管理页」本身不该成立。

修法是把 admin 子站的鉴权判断提到 `COMMON` 之前——admin 分支内部已经
单独放行了静态资源与 `/api/`，提前不会打不开样式。

这次没有顺手改：它和「全站 503」是两件事，混在一个提交里会让
「为什么改这个」说不清。`tests/unit/middleware-regression.mjs` 里有一条
测试把这个行为钉住了，改好之后那条测试会失败并提示改成断言 403。
