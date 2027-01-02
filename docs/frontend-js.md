# 前端 JS 逐文件说明

> 按文件名首字母排序。每个文件写三件事：**它是干什么的**、**功能是否完整**、
> **用户看到什么**（布局、尺寸、确切文字）。
>
> 全部 34 个文件均已审阅（`vendor/` 下的第三方库除外）。
> 本文只记录**当前行为**，发现的问题在文末统一列出。

## 加载顺序

`js/boot.js` 用 `document.write` 同步插入脚本，所以顺序即依赖顺序：

```
config.js  →  core.js  →  user-content.js  →  layout-sites.js  →  layout.js
           →  content.js  →  account.js  →  color-luma.js
           →  custom-color.js  →  email-check.js  →  plugins.js
           →  host-detect.js  →  resourcepacks.js  →  navigation.js
```

`boot.js` 之后的页面内联脚本可以同步访问 `window.fw`。

---

## boot.js — 193 行

### 作用

模块加载入口。页面上只写一行 `<script src="/js/boot.js" data-preset="xxx">`，
它按预设把一串模块用 `document.write` 插进文档。

### 八个预设

| preset | 额外加载 | 使用页面 |
|---|---|---|
| `base` | — | 403/404/500/503、editor |
| `page` | 工具卡片七件套 + `fw-events.js` | 18 个普通页面 |
| `page-list` | `list-page.js` | documents/entities/legends/objects/regions |
| `page-spa` | `spa.js` | index.html |
| `forum` | marked + purify | forum.html |
| `sandbox-home` | sandbox-home.js + marked + purify | sandbox/index.html |
| `sandbox` | sandbox.js | sandbox/search.html |
| `user` | user-page/ 下 15 个面板模块 | users/[uid].js 动态生成的主页 |

### 版本参数（缓存一致性）

页面引用写 `/js/boot.js?v=<版本号>`，所有页面模板必须使用相同版本号。`boot.js` 读取自己 `src` 上的查询串，
注入的每个模块都原样带上同一个 `?v=…`。原因：静态资源的缓存策略允许浏览器先用旧副本
并后台更新，如果页面已是新版、某个模块仍是旧版，就会出现「点了导航没有选中色、也没有
滑动动画」这类假故障（旧版 `spa.js` 不认新版 HTML 的指示条）。换版时只需统一改页面
引用里的版本号。

### 为什么用 `document.write`

页面内联脚本依赖 `fw.ui` 等全局对象**同步可用**。异步加载需要把所有内联脚本
包进 `then()`，改动面太大。代价是 `boot.js` 不能加 `async`/`defer`——加了
`document.write` 就失效。

### 功能完整性

完整。未知 preset 会回退到 `base` 并打 warning，不会白屏。

### 预设全部有使用者

八个 preset 都有页面在用。其中 `user` 的 HTML 由 Functions 在运行时拼出来
（`functions/users/[uid].js`），仓库里没有对应的 `.html` 文件 —— 只扫静态
页面会误判成"无人使用"。`check-skeleton.mjs` 现在两边都扫，并且反过来断言
"每个已声明的 preset 至少有一个使用者"，防止留下死预设。

---

## color-luma.js — 102 行

### 作用

一张「颜色变量 → 亮度百分比」的静态表，暗色与浅色各 39 项。它是自定义配色的
**单一事实来源**：`custom-color-early.js`（首屏恢复）与 `custom-color.js`（运行期
重算）都读它。

### 为什么不用 getComputedStyle

自定义配色本身写在 `:root` 上，读回来的是"已经上过色"的值，二次计算会在旧结果
上再叠一次——颜色越算越偏，极端情况下饱和度归零（表现为"配色突然变回默认"）。
另外 `<head>` 里执行时样式表还没解析完，根本读不到。

### 前端表现

无独立 UI。它是数据表。

### 维护约束

改 `css/common.css` 的颜色变量时必须同步更新这里的数字。两者不一致会让首屏
套色与运行期重算得出不同结果（页面会"跳一下"）。

---

## color-picker.js — 831 行

### 作用

取色器界面，三种视图：圆形色盘、方形色盘、RGB 滑块。挂在
`fw.createColorPicker(root, { onChange, mix })`。

### 前端表现

在个人主页「自定义颜色主题」弹窗里打开。三视图用顶部标签切换，底部有十六进制
输入框与对比色块，以及「上色强度」滑块（0–1，默认 0.6）。

### 对外接口

```
fw.createColorPicker(root, opts) -> {
  setColor(hex, mix),   // 只刷界面，不回调
  getColor(),           // { hex, mix }
  destroy()
}
```

### 功能完整性

完整。依赖 `fw.customColor`，缺失时不会初始化。

---

## config.js — 48 行

### 作用

前端全局配置，挂在 `window.FW_CONFIG`：主站地址、基础域名、四个子站地址、
本地开发端口、申诉邮箱。

### 换域名的操作清单（文件内注释）

1. 改本文件的 `mainHost` / `baseDomain` / `subHosts`
2. Cloudflare Pages 环境变量设 `BASE_DOMAIN`
3. 配 DNS 与证书
4. Pages 重新绑定自定义域名

### 注意

前端能读本文件，**后端不能**。后端的域名与合法 origin 走环境变量，见
`functions/_middleware.js` 与 `functions/api/_middleware.js`。

### 前端表现

无 UI。

---

## content.js — 605 行

### 作用

页面内容层的交互，六件独立的事：

1. **标签页切换**（`.wiki-tabs`）
2. **全站版权声明注入**（`‡ 引用/授权` 折叠块）
3. **图片授权注入**（扫描正文里的 `/local--files/` 图片）
4. **随机跳转**（`fw.randomRedirect`）
5. **表格自动包裹**（`.table-wrap`，防撑破布局）
6. **代码复制按钮 + 图片灯箱**
7. **页面更新轮询**（60 秒一次，最多 2 小时）

### 前端表现

**版权块**——每个页面底部：

```
‡ 引用/授权                                        ← <details> 折叠，默认收起
  （展开后）
  “家”，作者：A_weixiao、豆沙包，来自Face's World维基。
  原文链接：https://…/home.html。遵循 CC BY-SA 4.0 协议。
```

作者取自 `/api/page?path=` 的页面记录：原作者在前，共同创作者（`coAuthors`，
字符串或 `{ name }` 对象）按记录顺序用顿号连接，重名只保留一次。
页面未收录或接口失败时退回不含「作者：」的兜底文案。

标题来源三级回退：页面上 `<h1>` → `document.title`（去掉 `· 站点名`）→ 路径推断。
之所以要回退：用户主页的标题由 `user-page.js` 异步注入，首次渲染时可能还没有。

**图片授权**——正文图片下方追加：

```
图片名称：xxx.png
站内链接：https://…/local--files/xxx.png
来源链接：（有则显示，原创显示"本站原创"）
作者：xxx
授权协议：CC BY-SA 4.0
```

CC0 / 公有领域的图只显示名称、链接、协议三行。

**代码块**——每个 `<pre>` 右上角出现「复制」按钮（悬停才显示，触屏设备常显）。
点击变「已复制」，1.5 秒后复原。

**图片灯箱**——点正文图片全屏查看，点任意处或图片关闭。

**表格**——正文与评论区的宽表格自动套一层可横向滚动的容器。
用 `MutationObserver` 监听动态插入的表格。

**页面更新提示**——同一页面被他人改动时弹窗：

```
页面已更新
这个页面刚刚更新了。
刷新页面观看更新的内容。
[ 取消 ]  [ 刷新 ]
```

取消后 5 分钟再查。页面隐藏时暂停轮询。

### 功能完整性

完整。

### 发现的问题

**图片授权依赖 `.region-content` 与 `#fw-license-root` 同时存在**，缺一个就
静默 return。本轮骨架统一后所有页面都满足（见 `check-skeleton.mjs`）。

---

## core.js — 1474 行

### 作用

全站基础设施，一个文件装五样东西：

| 段 | 内容 |
|---|---|
| 1 | HTML 净化 `sanitizeHtml`、转义 `esc`/`escapeAttr`、`renderFaceInTitle` |
| 2 | Markdown 渲染（依赖 marked + DOMPurify，无则降级为纯文本） |
| 3 | `fw.util`：`stripHtml`、`stripHtmlStrict`、`formatTime`、`copyText` |
| 4 | `fw.fetchWithFallback`：API 失败时回退 JSON 镜像，顶部弹黄色警告条 |
| 5 | `fw.ui`：alert / confirm / prompt / panel 四套弹窗 |
| 6 | 自定义下拉组件（替换原生 `<select>` 外观） |
| 7 | 评级卡 Web Component（`<rating-card>`） |

### 前端表现

**`fw.ui` 弹窗**——居中，380px 宽，深色卡片。标题按 type 着色：

| type | 标题文字 | 颜色 |
|---|---|---|
| `info` | 提示 | 默认 |
| `success` | 成功 | 绿 |
| `warn` | 注意 | 橙 |
| `error` | 错误 | 红 |
| `danger` | 警告 | 红 |

消息里的 `\n` 转成 `<br>`。按钮右对齐。

**降级警告条**——API 挂掉时页面顶部出现：

```
⚠️ 数据库连接异常，当前展示的是 最近同步的镜像快照（可能有延迟）。  刷新重试
```

橙底黑字，`z-index: 99999`，同时给 `body` 加 40px 上边距避免遮挡导航。

**自定义下拉**——原生 `<select>` 被隐藏，换成一个按钮 + 浮层列表。
`data-searchable` 属性打开搜索框（选项多的场景）。

**评级卡**——

```
┌────────────────┬──────────────────────────────┐
│ 生存难度        │ 区域名称            REGION   │
│                │ 安全    ████░░░░░  优        │
│   ●            │ 稳定    ███░░░░░░  良        │
│                │ 宜居    ████░░░░░  优        │
│ Region =) -0   │ 危险存在 █░░░░░░░░  低       │
└────────────────┴──────────────────────────────┘
```

左侧窄栏显示类型、大字等级、编号；右侧显示名称与四行进度条。
`level` 属性决定配色（safe/low/mid/high/extreme/unknown）。
`code` 里的 `=)` 会渲染成内联表情。

### 功能完整性

完整。`sanitizeHtml` 是白名单实现，不是黑名单。

---

## custom-color-early.js — 96 行

### 作用

自定义配色的**首屏恢复**。必须在 `<head>` 内同步执行，早于首次绘制——
否则页面先按默认配色画一遍再被覆盖，视觉上"闪一下"。

### 与 custom-color.js 的分工

| | early | 运行期 |
|---|---|---|
| 时机 | `<head>`，同步 | `boot.js`，DOMContentLoaded |
| 取色值 | `FW_COLOR_LUMA` 静态表 | 同一张表 |
| 职责 | 只做"读 localStorage → 立刻写样式" | 完整 API + 开关 + 主题切换重算 |

### 前端表现

无独立 UI。它决定"刷新页面时配色是否闪一下"。

---

## custom-color.js — 272 行

### 作用

自定义颜色主题的完整实现。原理：现有两套主题的所有颜色变量都是**纯灰度**，
彼此只差亮度。保留每个变量的亮度，只换色相与饱和度，就得到一套色调统一、
层次不变的配色。

```
灰阶亮度 L 保持不变  →  对比度关系不变  →  不需要逐个组件调
色相 H、饱和度 S 换成用户的
```

### 对外接口

```
fw.customColor.apply(hex, mix, silent)   // 应用配色
fw.customColor.reset()                   // 恢复默认并清空记录
fw.customColor.disable()                 // 只关开关，保留色值
fw.customColor.restore()                 // 按 localStorage 恢复
fw.customColor.setEnabled(on, hex, mix)  // 开关
fw.customColor.readSaved()               // 读当前保存
fw.customColor.vars                      // 可上色的变量名数组
```

### 前端表现

在个人主页「自定义颜色主题」里。选色后整套配色立刻变化：

- 背景保持原亮度（深色还是深色）
- 正文依然比背景亮
- 强调色（链接、按钮边框）带上用户选的色相

**板式优先**：`data-theme` 不是 `dark`/`light` 时（如 moonlight），
`applyCustomColor` 直接返回 `false`，不叠加。

**纯黑纯白不上色**：亮度 ≤2% 或 ≥98% 的变量保持原样。

### 功能完整性

完整。这里曾有 `enabled` 字段丢失的 bug（改颜色会清掉开关状态，导致
"配色只在设置页生效"），已修——`apply` 现在会保留原有 `enabled`。

---

## download-home.js — 87 行

### 作用

下载站首页的资源卡片列表。拉 `/api/downloads`，渲染网格，支持搜索过滤。

### 前端表现

卡片网格，每张：

```
┌──────────────────┐
│   [📦]            │   ← 图标：URL 用 <img>，其余当 Emoji
│   资源名称         │
│   版本 v1.0.0 · 12 次下载 │
│   [分类标签]        │
└──────────────────┘
```

整卡是链接，跳 `/download/info.html?id=…`。

搜索框输入有 200ms 防抖，匹配名称与分类。无结果显示「没有匹配的资源」。
加载失败显示红字「加载失败：xxx」。

站长登录后右上角出现「发布新资源」按钮（等 `fw.rolesReady` 完成才判断）。

### 功能完整性

完整。

---

## download-info.js — 380 行

### 作用

单个资源的详情页：图标、名称、版本、适用系统、下载/启用按钮、依赖列表、
更新日志、源代码。

### 前端表现

顶部是「图标 + 标题 + 版本号 + 适用系统」的横排，下面是按钮区：

- **站内插件**（`plugin_type === 'internal'`）→「启用插件」或「禁用插件」
- **外部资源** →「下载本资源」
- 站长或原作者额外看到「删除资源」

站内插件还会显示橙框警告：

```
⚠️ 插件安全提示：
站内插件（CSS/JS）将直接在当前页面运行。即使经过人工审核，也无法保证绝对安全。
强烈建议在启用前下载下方源代码，发送给你的 AI 助手审查是否存在恶意收集信息或篡改页面的代码。
```

依赖区：

```
依赖要求：
  [必须] 某资源 - 缺少会导致功能异常
  [可选] 另一个
```

外部扩展的页面顶部会多一行红字：「这是第三方扩展，需要配合主包使用。」

### 功能完整性

**有冗余**：第 24–32 行和第 35–44 行**各请求了一次同一个接口**
（`/api/downloads/info?id=`），两次都调用 `render()`。第二次请求是死代码。

---

## download-upload.js — 390 行

### 作用

资源发布页。两种模式：

1. **GitHub 模式**——填仓库地址，后端自动解析并校验必需文件
2. **手动模式**——逐个填字段 + 上传文件

### 前端表现

初始是一个模式选择页，两个大按钮。点进去后表单展开，左上角「返回」可退回。

手动模式表单分五段：

```
基础信息
  资源名称 *        [＿＿＿＿]
  版本 *            [v1.0.0]      ← pattern 校验 ^v\d+\.\d+\.\d+$
  分类              [如：工具、文档]
  适用系统          [如：Windows 10+]
  图标 (Emoji/URL)  [如：📦 或 /local--files/icon.png]
  类型              [外部插件 / 站内插件]

依赖管理
  [+ 添加依赖]      ← 每行：搜索框 + 必须/可选 + 说明

内容详情
  介绍 (Markdown)   [4 行文本框]
  许可证            [MIT]
  更新日志 (Markdown) [4 行文本框]

文件上传 (单文件最大 10MB)
  下载本体 (选填)    [选择文件]
  源代码 (必填)      [URL] 或 [选择文件]

[ 发布资源 ]
```

顶部有合规提示：

```
发布前请务必阅读《发布规范与常见问题》，以免上传失败。
合规提示：请确保您上传的软件、源代码或插件拥有合法的分发权利，…
```

### 功能完整性

完整。

---

## email-check.js — 205 行

### 作用

邮箱可用性提示。本站用 Resend 发信，发件域缺 DKIM/DMARC，国内主流邮箱
（163/126/QQ 等 18 个域）会拒收或判垃圾。与其等用户点「获取验证码」才失败，
不如失焦时就提示。

### 策略

**白名单式，但不阻止提交**。只有明确收不到的域名给警告，其余放行。
判断可能过时，真拒收时后端仍会返回错误——比硬性拦截安全。

### 前端表现

输入框失焦时若命中黑名单：

- 输入框边框变红（`#e05050`）
- 下方出现橙字提示：

```
该邮箱可能收不到本站邮件（发件方被多数国内邮箱拦截），建议换 Gmail / Outlook / QQ 之外的邮箱
```

输入过程中只在**原本就是错误态**时复检，避免边打字边变红。

### 使用位置

登录弹窗的邮箱框、个人主页的「添加邮箱」表单。

---

## fw-events.js — 声明式交互预设

### 作用

声明式事件总线——让创作者用 HTML 属性实现交互，不用写 JS。动作走白名单。
页面预设会自动加载它；创作者只需写下面这些 `data-fw-*` 属性，不需要添加
`<script>` 标签或编写 JavaScript。

```html
<button data-fw-on="toggle|#panel|hidden">折叠</button>
<button data-fw-on="scroll|#section-2|80">跳到第二节</button>
<button data-fw-on="copy|要复制的文本">复制</button>
<button data-fw-on="copy-from|#invite-code|value">复制输入框内容</button>
<button data-fw-on="dialog|#help|open">打开说明</button>
```

### 九个动作

| 动作 | 参数 |
|---|---|
| `toggle` / `add` / `remove` | `\|选择器\|类名` |
| `scroll` | `\|选择器\|偏移px` |
| `copy` | `\|文本` |
| `copy-from` | `\|选择器\|text 或 value`（省略时为 `text`） |
| `dialog` | `\|选择器\|open 或 close`（仅作用于 `<dialog>`） |
| `attr` | `\|选择器\|属性\|值` |
| `style` | `\|选择器\|属性\|值` |

### 标签页

给容器加 `data-fw-tabs`，每个按钮用 `data-fw-tab` 指向对应面板的 id。
脚本负责切换 `aria-selected`、焦点顺序和面板显示；左右方向键切换相邻标签，
`Home` / `End` 跳到首尾。容器内的面板 id 应唯一。

```html
<div data-fw-tabs>
  <div role="tablist" aria-label="介绍">
    <button type="button" role="tab" id="tab-intro" aria-controls="panel-intro"
      data-fw-tab="panel-intro" aria-selected="true">介绍</button>
    <button type="button" role="tab" id="tab-details" aria-controls="panel-details"
      data-fw-tab="panel-details" aria-selected="false">详情</button>
  </div>
  <section id="panel-intro" role="tabpanel" aria-labelledby="tab-intro">介绍内容</section>
  <section id="panel-details" role="tabpanel" aria-labelledby="tab-details" hidden>详情内容</section>
</div>
```

### 安全拦截

- 动作必须在白名单内
- `copy-from` 只读取元素的文本或表单值；`dialog` 只控制原生 `<dialog>`
- `attr` 禁止修改事件、链接、表单提交、`srcdoc`、内联样式等危险属性；`src`
  仅允许安全地更新图片或媒体资源
- `style` 禁止修改 `position` / `z-index` / `display` / `visibility` / `cssText`，
  也会拒绝危险 URL 和旧式 `expression()` 值

### 作用域

页面有多个同类组件时，给父容器加 `data-fw-scope`，选择器只在容器内查找。

### 键盘

```html
<button data-fw-key="e" data-fw-on="toggle|#door|open">按 E 开门</button>
```

焦点在输入框内时不触发。要让快捷键只在某个区域内工作，给区域加
`data-fw-scope tabindex="0"`；只有焦点位于该区域时才触发。

### 前端表现

无固定 UI——它让创作者写出可点击的东西。

---

## history.js — 261 行（page-actions/）

### 作用

页面底部的「历史版本」面板。拉 `/api/page/history`，列出版本，支持查看与回滚。

### 前端表现

点「历史版本」卡片展开：

```
修订历史（12）
┌────────────────────────────────────────┐
│ 2026-11-29 14:07  A_weixiao  [当前版本] │
│ Edit regions.html: 更新区域描述          │
│ [ 查看 ]                                │
├────────────────────────────────────────┤
│ 2026-11-28 22:21  helper                │
│ Edit regions.html: 补充          [查看][回滚到此版本] │
└────────────────────────────────────────┘
```

- 首项标「当前版本」，没有回滚按钮
- 只有**作者本人或站长**能看到「回滚到此版本」
- 已注销用户显示灰字「系统」

### 功能完整性

完整。

---

## host-detect.js — 223 行

### 作用

判断页面是不是被桌面应用打开的。资源包在用户本地，只有应用能提供；
普通浏览器访问时不能去拉本地服务。

### 判定依据

URL 上的 `?__fw_host=<端口>`——应用打开维基页面时带上。普通浏览器没有这个
参数，第一道就过不去，连请求都不发。

拿不到参数时从 `sessionStorage` 读（`fw:hostPort`），这样应用内点站内链接换页
后仍然有效。

### 二次验证

拿到端口后还要请求一次 `http://127.0.0.1:<端口>/__packs.json`，只有返回
`{ host: 'app' }` 才认——回环上可能跑着别人的程序。超时 900ms。
从应用 1.1.0 起清单里还带 `version` 字段（当前应用版本号，如 `1.1.0`），
探测结果里的 `version` 即来自它；旧版应用没有该字段时为 `null`。

### 令牌

`__fw_token` 从 URL 或 `sessionStorage` 读，用于 `<link>`/`<script>` 这类
不能自定义请求头的请求。格式校验 `^[a-f0-9]{16,128}$`。

### 对外接口

```
fwHost.probe()        // 同步，探测完成前一律 isApp: false
fwHost.probeAsync()   // 异步，唯一可靠的方式
fwHost.detectPort()
fwHost.detectToken()
fwHost.withToken(url) // 给 URL 追加令牌参数
fwHost.parseVersion(raw)          // 解析 "1.1.0-alpha" → { major, minor, patch, pre }，失败返回 null
fwHost.compareVersions(a, b)      // 语义化版本比较（数字标识 < 字母标识，正式版 > 预发布）
fwHost.isVersionAtLeast(v, min)   // v >= min；任一解析失败返回 false
```

### 前端表现

本身无 UI。它决定"资源包是否加载"，以及设置面板里的「应用设置」是否显示。

---

## 应用设置（更新设置 / 托盘最小化 / 开机自启）— user-page/settings/app.js

个人主页 → 设置 → **应用设置**，仅在检测到页面运行在桌面应用里时显示；
普通浏览器访问时整段隐藏，也不发任何本地请求。应用版本号 **≥ 1.1.0-alpha**
（v1.1.0 的测试版起；`MIN_APP_VERSION = '1.1.0-alpha'`）时才显示里面的设置项：
`1.1.0-alpha`、`1.1.0-beta`、`1.1.0` 及之后的版本都显示，`1.0.8-alpha`、`1.0.8`、`1.0.9` 等更早版本不显示。
（版本比较用 `fwHost.isVersionAtLeast` / `compareVersions`，按语义化版本：`1.0.8-alpha < 1.1.0-alpha < 1.1.0-beta < 1.1.0`。）

面板里有五项（前四项是设置，后两项是状态与操作）：

- **更新设置**：下拉框，两个选项对应桌面端 `UpdateChannel`
- **最小化到托盘**：复选框。开启后点关闭按钮只是把窗口隐藏到系统托盘（macOS 上是菜单栏），后台继续运行，从托盘菜单恢复或退出
- **开机自启**：复选框。开启后登录系统时自动启动 Face's World
- **当前版本 / 检查更新**：显示当前版本号（`v1.1.0-alpha` 等）；「检查更新」按钮触发一次手动检查（`POST /__update/check`），随后轮询 `GET /__settings.json` 的 `update` 字段，把结果文案显示在版本行下方：
  - `checking` → 正在检查更新…
  - `up_to_date` → 已是最新版本（附检查时间）
  - `update_available` → 发现新版本 X，正在准备安装…
  - `failed` → 检查更新失败：原因（网络、缺少平台安装包、缺少 SHA-256 摘要、下载或校验失败等，均由宿主整理成用户可读的中文摘要）
  - `idle` → 本次运行还没检查过；若 `lastInstall` 有值，显示「上次更新：from → to（安装时间）」（更新后验证）
- **打开日志目录**：按钮调用 `POST /__update/open-log`，由宿主用系统文件管理器打开日志目录（Windows `ShellExecuteW` / macOS `NSWorkspace`）

两个开关行初始 `hidden`，只有设置接口返回了对应字段（`typeof data.minimizeToTray === 'boolean'` / `typeof data.autoStart === 'boolean'`）
才显示并绑定；旧宿主不返回这两个字段时只是不显示，不会报错。当前版本行与日志行初始也 `hidden`，探测到桌面应用且版本达标后显示。

版本号写作 `A.B.C`，语义是 **应用.版本号.修订号**：
`A` 是应用位，加 1 就是另一个应用；`B` 是**版本号**，一次有主题的大更新（类似游戏的“主题更新”）；
`C` 是**修订号**，`1.x.y` 都是 `1.x.0` 的修订版。例如 `1.1.0 → 1.1.1` 是修订号更新，`1.1.0 → 1.2.0` 是版本号（主题）更新。
「版本号」更新（B 增加）属于发布纪律，由发版者保证：不能是当前版本号的修订内容、主题要与当前版本号的主题不一致、不能是小量更新；
客户端只比较版本号。按此语义，`1.(x+1).0` 是独立的新主题更新，其内容**不需要**包含 `1.x.y` 的修订内容。同时按标准语义（SemVer 预发布规则）：测试版（预发布）期间引入并保留到正式版的变更属于该正式版的更新内容，必须写入该正式版的发行说明（如 `1.2.0-beta.2` 引入、保留到 `1.2.0` 的变更列在 `1.2.0` 里）。下拉框两个选项对应桌面端 `UpdateChannel`：

| 选项 | 值 | 行为（A.B.C = 应用.版本号.修订号） |
|---|---|---|
| 正式版（默认） | `stable` | 只接收正式版（忽略预发布）；只要候选版本严格新于当前就更新：修订号更新（`1.1.0` → `1.1.1`）与版本号更新（`1.1.0` → `1.2.0`，也含 `2.0.0`）都会收到；当前是 `1.1.0-alpha` / `1.2.0-beta` 这类预发布时，同号正式版（`1.1.0` / `1.2.0`）也接收（转正） |
| 测试版 | `beta` | 只要有比当前更新的版本就更新（含 alpha / beta / rc 等预发布） |

旧版的「大版本（`major`）/ 小版本（`minor`）」两个通道已废弃（无人在用）：桌面端不再识别这两个值，读到会回落到默认「正式版」；
站点端下拉框只有正式版 / 测试版两项。

读写走桌面应用的本地回环接口（经 `fwHost.withToken` 带令牌）：

```
GET  /__settings.json
  → { host: 'app', version: '1.1.0', updateChannel: 'stable', minimizeToTray: false, autoStart: false,
      update: { state: 'idle' | 'checking' | 'up_to_date' | 'update_available' | 'failed',
                current: '1.1.0', latest: null | '1.2.0', error: null | '原因', checkedAt: null | '2026-12-24T12:00:00Z' },
      lastInstall: null | { from: '1.1.0-alpha', to: '1.1.0', installedAt: '2026-12-24T12:00:00Z' } }
POST /__settings.json { updateChannel: 'beta' }    → 部分更新：只改出现的字段
POST /__settings.json { minimizeToTray: true }     → 保存后的同一结构；类型不对返回 400
POST /__settings.json { autoStart: true }          → 未知字段忽略
POST /__update/check                                → 202 + { state: 'checking', ... }；已在检查中不重复触发；无令牌 403；宿主未注册回调 501
GET  /__update/check                                → 最近一次检查状态（同一结构）
POST /__update/open-log                             → 200 { ok: true }；无令牌 403；宿主未注册回调 501
```

`/__update/check` 与 `/__update/open-log` 与设置接口一样要求本次启动的访问令牌；只接受 POST（`/__update/check` 另接受 GET 读状态）。
手动检查与后台自动检测走同一套 `check_update`（检查 GitHub Releases → 按通道选版本 → 下载并校验 SHA-256）；
自动更新本身仍保持静默，只有手动检查才把失败原因或无更新结果展示给用户。
`update_available` 后宿主会把已下载的更新投递到 UI 线程走统一的安装流程（有未保存改动时仍暂缓安装，保存后再装）。

桌面端把设置保存在本机 `app-settings.json`（状态目录下），后台更新检测
（`src/update.rs` 的 `check_and_download`）按通道过滤 GitHub Release：
没有符合通道的新版本时什么也不发生；有则自动下载、校验并安装。
`minimizeToTray` 与 `autoStart` 保存后由宿主立即生效：Windows 写
`HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 下的 `FacesWorld`（关闭时删除该值），
macOS 写 / 删 `~/Library/LaunchAgents/cc.gn0.facesworld.autostart.plist`；
托盘最小化打开时会创建托盘图标（macOS 为菜单栏状态项），关闭时移除；首次因最小化到托盘而隐藏窗口时会给出一次提示（Windows 托盘气泡 / macOS Dock 跳动），并写明如何恢复与退出。
旧版应用没有 `/__settings.json` 接口，但也没有 `version` 字段，所以根本不会
走到读写这一步。

---
## layout.js — 286 行

### 作用

三件事：注入页头/侧栏/页脚、主题切换、侧栏折叠。

### 站点识别

从 `location.hostname` 判断当前是哪个子站（`sandbox.` / `download.` /
`admin.` / `other.` 前缀），取 `window.fwSites` 里对应的配置。

### 页头

优先级：站点配置 → 板式覆盖 → 页面属性（`data-header-title`）。

```html
<div class="header-center">
  <h1><a href="/">Face's World</a></h1>
  <div class="subtitle">与脸共度余生</div>
</div>
```

板式覆盖表里目前只有一项：`moonlight` → 「月之明 / 海上生明月」。

带 `data-custom-header` 属性的 `.site-header` 不会被覆盖。

### 侧栏

`#leftSidebar` 为空时才注入（所以页面可以自己写侧栏）。

### 页脚

```
用户服务协议 · 隐私政策 · 版权投诉
©2026 Face's World维基 · 如无特殊声明，遵循 CC BY-SA 4.0 协议
```

### 跨站链接

带 `data-host` 属性的链接在 100ms 后补全 host，避免在 HTML 里硬编码子站域名。

### 主题切换

`fw.setTheme('light'|'dark')` 或派发 `fw-theme-change` 事件。
切换时加 `.theme-transitioning` 类，350ms 内平滑过渡（`transition` 刻意不含
`color`——中间态文字会与背景交叉重合，出现短暂消隐）。

**板式不参与**：`data-theme` 不是 dark/light 时整体跳过。

### 侧栏折叠

按钮点击切换 `sidebar-collapsed` 类并存 `localStorage`。
窄屏（≤768px，或触屏 ≤1024px）下点击侧栏外部自动收起。
视口跨越窄/宽边界时按偏好恢复。

### 功能完整性

完整。

---

## layout-sites.js — 193 行

### 作用

四个子站的页头文案、侧栏、页脚配置，挂在 `window.fwSites`。

### 前端表现

| 站点 | 标题 | 副标题 |
|---|---|---|
| 主站 | Face's World | 与脸共度余生 |
| 沙盒站 | Face's World沙盒站 | 千仞高塔，筑基于此 |
| 下载站 | Face's World下载站 | 万般利器，皆汇于斯 |
| 职员站 | Face's World职员站 | 维持世界的秩序 |
| 其他站 | Face's World站点 | 边缘与过渡 |

侧栏公共部分：站点导航（主站/沙盒/职员/其他）+ 社区（站规）。
主站额外有「页面」分组（区域/生物/物品/传说/文档/板式，各带随机入口）与
「功能与管理」（页面搜索/用户搜索）。

沙盒站侧栏：草稿搜索 / 创作者教程 / 站内图片。

### 新增子站的五步

文件内注释写明了：本文件追加 → `_middleware.js` 的 `SUB_SITES` 追加 → DNS
CNAME → Pages 自定义域名 → 环境变量。

---

## list-page.js — 194 行

### 作用

总览页的编号列表。先渲染 1–99 的静态骨架，再用 `/api/page` 的数据填显示名。

### 前端表现

每行：

```
Region =) -1 - 某区域名称        ← 无数据时显示 [No Data]
Region =) -2 - 另一个
  └ Region =) -2.1 - 子区域      ← 子项缩进一级
```

子区域文件名格式 `region-xxx-N-M.html`，只支持一层嵌套。

### 功能完整性

完整。

### 已修

`applyData` 原用 `ul.querySelectorAll(':scope > li')`。`:scope` 在 Safari 14
以下不支持，会抛 `SyntaxError` 让整个 `applyData` 中断——页面只剩 1–99 的
静态骨架与 `[No Data]`。改成遍历 `children` 再按 `tagName` 过滤，行为等价、
零兼容风险。

---

## navigation.js

### 作用

拦截主站同源页面链接并执行软导航：通过 fetch 读取目标 HTML，保留公共页眉、
侧栏和页脚，只更新页面内容、元信息、样式与路由脚本。浏览器前进/后退与滚动
位置通过 History API 管理；路由脚本的事件监听器在离页时统一清理。

外站、API、下载与媒体链接照常交给浏览器处理。目标页面不使用主站外壳、
请求失败或路由脚本加载失败时，会记录错误并退回普通整页导航。

发起软导航时，主内容区会立即清空并只显示带 `role="status"` 的
「正在加载...」占位；目标内容和路由脚本就绪后再替换为真实页面。
占位继承 `.region-content` 的排版作用域，并遵守减少动态效果设置。

### 账号页

登录和注册共用 `login.html`：默认显示登录，`?mode=register` 切换为注册，
`?mode=email-login` 进入邮箱验证码登录；`return` 参数在切换模式时保留。
旧 `/register.html` 由静态重定向转到 `/login.html?mode=register`。

### 功能完整性

完整。

---

## page-actions.js — 742 行

### 作用

页面底部的工具卡片区。拉 `/api/page?path=` 拿到页面记录，渲染九张卡片与
六个面板，然后把各子模块注册进来。

### 前端表现

模板里定义了十张卡片，按页面类型取舍后普通页面显示九张：

```
[评分] [编辑] [标签] [重命名] [作者] [讨论] [反向链接] [历史版本] [源代码]
```

草稿页少「评分」「反向链接」「历史版本」「源代码」，多一张「编辑」，
共 5 张：「标签」「重命名」「作者」「讨论」「编辑」。
这张「编辑」（`paEditSource`）点开是浏览器内正文编辑器，只改 `EDIT`
区段。它和正式页面那张「编辑」（`paEdit`，展开出「在沙盒站内编辑」
「在桌面编辑器中打开」等）同名但不同物；草稿页对 `paEdit` 是隐藏的，
所以草稿页没有面板、也没有桌面应用入口 —— 用桌面应用请直接打开它
按同名文件找，或走 `/editor.html`。

页面未收录到索引时卡片禁用，`title` 显示「该页面尚未收录到索引」。

**六个面板**：

| 面板 | 内容 |
|---|---|
| 评分 | 当前分数 `+` `−` `✕` 三个按钮 + 「+ 为此页评分的人（N）」可展开列表 |
| 编辑 | 「在沙盒站内编辑」「在桌面编辑器中打开」「管理员选项」「移至旧页面」 |
| 管理员 | 「移至保留页面」「移至旧页面」「允许移动」「删除页面」（红色） |
| 标签 | 子模块渲染 |
| 重命名 | 子模块渲染 |
| 作者 | 子模块渲染 |
| 源代码 | 头部「页面源代码」+「复制」「✕」，下方 `<pre>` |

**添加共同创作者弹窗**：

```
添加共同创作者
[ 用户名 或 用户 ID        ]
[ 自定义标签（2-5 字）      ]
[ 取消 ] [ 添加 ]
```

### 加载失败的表现

`/api/page` 断网/500/JSON 损坏时，整条 Promise 链中断。现在会渲染：

```
工具卡片加载失败                    [ 重试 ]
```

正常时不显示这条。

### 功能完整性

完整。本轮修了两处：整链只有 `console.error` 无界面提示、以及这个区块在
失败时整块消失。

---

## plugins.js — 51 行

### 作用

加载用户启用的站内 CSS 插件。拉 `/api/downloads/active`，对每个
`main_file_url` 以 `.css` 结尾的插件插一个 `<link>`。

### 安全熔断

URL 带 `?disable_plugins=1` 时整个文件不做任何事：

```
[plugins] 插件加载已被安全熔断，当前处于纯净模式
```

用于某个插件把页面搞崩时的紧急脱困。

### 样式选择

用户选定的「样式插件」额外加 `data-style-active="1"` 属性，供样式自己判断
"我是不是当前生效的那个"。

### 前端表现

无固定 UI——插件自己的样式决定看到什么。

---

## rating.js — 275 行（page-actions/）

### 作用

评分面板与反向链接。草稿页没有评分按钮，整体跳过评分部分；反向链接仍然初始化。

### 前端表现

评分行：当前分数（大号）+ 三个按钮：

```
  3    [+]  [−]  [✕]
```

点 `+` 加一、`−` 减一、`✕` 清零。分数实时更新，未登录时引导登录。

下方「+ 为此页评分的人（N）」可展开，列出用户名与各自分数。

反向链接面板列出指向本页的其它页面，每条是链接。

### 功能完整性

完整。

---

## rename.js — 238 行（page-actions/）

### 作用

重命名（标题 + 文件名）。草稿只支持改标题，文件名创建后不可改。

### 前端表现

普通页面：

```
重命名
标题    [原标题            ]
文件名  [old-name    ].html
只能包含小写字母、数字、连字符
[ 保存 ]
```

草稿页只有标题一行 + 提示「草稿只支持改标题。文件名创建后不可改。」

### 功能完整性

完整。`pathInput` 在草稿模式下不存在，代码里对它判空是对的。

---

## resourcepacks.js — 198 行

### 作用

站点侧的资源包加载器。只有两个条件同时成立才做事：

1. 当前页面由桌面应用打开（`fwHost.probeAsync()`）
2. 清单里有 `site` 组的 css/js

### 前端表现

无固定 UI。装了资源包的页面会被注入它的 CSS/JS。

### 安全边界

只从 `127.0.0.1` 回环服务取，不接受任意 URL。包里的 JS 与站点自身脚本权限
相同——所以只能装信任来源的包。

### 加载顺序

CSS 先于 JS，包之间按清单顺序。同一文件只插一次。

### 状态暴露

`window.fwResourcePacks` 记录 `host` / `all` / `loaded` / `failed`，
并派发 `fw:packs-loaded` 事件。

### 功能完整性

完整。注释里记录了两个曾经的坑：`if (!fw) return` 导致静默不干活、
`base` 声明在 `run()` 内部导致 `ReferenceError`。

---

## sandbox.js — 324 行

### 作用

沙盒站草稿列表页的交互。

### 前端表现

草稿卡片列表，每张显示标题、作者、时间、状态。卡片上有「提交审核」与
「删除」按钮（作者本人可见）。

点击卡片本体打开该草稿。

### 功能完整性

完整。

---

## sandbox-home.js — 434 行

### 作用

沙盒站主页的新建表单：页面 / 板式两种类型的切换、板式下拉加载、表单提交。

### 前端表现

```
类型      ( ) 页面   ( ) 板式
文件名    [＿＿＿＿]
标题      [＿＿＿＿]
标签      [＿＿＿＿]
板式      [默认板式 ▾]
          选好之后无法从编辑器里修改，需谨慎选择。
目标站    [主站 ▾]           ← 仅站长可见
          仅站长可指定。选好之后无法修改。

[ 清空 ]  [ 创建 ]
```

切到「板式」时，标题/标签/板式行换成：展示图片、板式分类、板式描述、
板式主标题、版式副标题。

### 功能完整性

完整。

---

## source.js — 89 行（page-actions/）

### 作用

页面源代码的只读展示。点「源代码」卡片展开，拉 `/api/page/source`，填进 `<pre>`。

### 前端表现

```
页面源代码                     [复制] [✕]
┌──────────────────────────────────────┐
│ <!DOCTYPE html>                       │
│ …                                     │
└──────────────────────────────────────┘
```

首次展开时显示「正在加载…」，加载一次后缓存。复制按钮变「已复制」1.5 秒。

### 历史

这里曾有一个能改整个文件的内置 CodeMirror 编辑器，因 SPA 里的滚动区高度、
样式加载、骨架锁行反复出问题而被移除。完整编辑交给桌面应用。

后来加回了一个**只改区段**的简易版，见 `js/page-actions/editor.js`。
它针对那三个问题分别换了做法：编辑器里只装标记之间的内容（`EDIT_START` /
`EDIT_END` 装正文，`STYLE_START` / `STYLE_END` 装样式；骨架不进编辑框，
所以不用锁行，也不可能被改坏）、容器给固定高度（`460px`，窄屏 `320px`）、
样式全部用 `#paEditorBlock` 收口。CodeMirror 只在首次展开时懒加载。
对外的能力边界写在「四、阶段 3A」的对比表里。

**保存只发区段，不发整篇**：请求体是 `{ path, style?, editable? }`，
没改的区段不发送。服务端读回完整文件、按标记就地替换（见
`sandbox-functions.md` 的 `/api/draft/content`）。早先那版是前端把区段
拼回骨架再整篇提交，保护全在客户端 —— 接口公开可调，绕过页面直接 POST
一整份 HTML 就能抹掉骨架。把拼接放到服务端之后，客户端送来的东西再乱
也只落在一对标记之间。

### 功能完整性

完整。

---

## spa.js — 249 行

### 作用

主站首页的分页 SPA：标签切换、随机卡片动画、站点统计、「新增」列表、
精品区占位。

### 前端表现

**五个分页**：探索 / 世界 / 事物 / 故事 / 归档。点导航切换，URL 哈希同步
（`#world` 等）。直接访问 `#world` 会打开对应分页。

**随机卡片**——12 个随机字符每 100ms 刷新一次，制造"乱码"效果。页面隐藏时
暂停（`visibilitychange`）。点击后卡片消失并弹「此内容不存在」——它是未实现的
占位入口。

**站点统计**：

```
12 个页面 · 5 位用户 · 30 条评论 · 3 个板式
```

**新增列表**——四个分类（区域/生物/物品/故事），每类取最近 6 条，按日期倒序。
无数据时显示「—尚无数据—」。

**精品区**——标题与摘要都为空时显示占位。

### 功能完整性

完整。

---

## tags.js — 244 行（page-actions/）

### 作用

标签管理面板。展示当前标签，支持增删。

### 前端表现

标签展示为一排小胶囊，每个可点 ✕ 删除；下方输入框加新标签，回车提交。

### 功能完整性

完整。

---

## 板式样式编辑器（已并入 page-actions）

原先有一份独立的 `js/theme-editor.js`，挂在板式预览页 `/drafts/xxx.css.html`
上。那个预览页已取消，编辑器也删了 —— 板式改走 `js/page-actions/editor.js`
的「编辑」面板，与普通草稿同一套入口：

```
编辑   已加载              [还原] [保存] ✕
┌ 样式 ┐
│ :root {                                   │
│   --bg-body: #12141a;                     │
│ }                                         │
└──────────────────────────────────────────┘
```

- 板式只出「样式」一个区段（普通草稿是「正文 / 样式」两个）
- CodeMirror 用 `mode: 'css'`
- 读写在 `/api/meta/theme-edit`，落的是 `drafts/<id>.css`
- 保存后刷新即可见效果，不再等 Cloudflare Pages 重新部署

详见 [sandbox-creator-flow.md](./sandbox-creator-flow.md) 第五节。

---

## theme-init.js — 90 行

### 作用

主题与侧栏的**同步**初始化，在 `<head>` 内、`common.css` 之前执行。
目的是消除主题闪烁（FOUC）与侧栏动画闪烁（FOUG）。
同时负责首屏渲染闸门：给 `<html>` 加 `.fw-booting`（由 `common.css` 把
`body` 直接子元素设为 `visibility:hidden`，布局和背景照常），并挂一个
6 秒兜底定时器，核心脚本异常时强制放行，不让页面永久空白。

### 首屏渲染闸门（foug）

为什么需要：页头标题由 `layout.js` 注入、账号区由 `account.js` 异步返回
`/api/account/bootstrap` 后注入、引用/授权块由 `content.js` 异步取作者后
重绘、底部工具卡片由 `page-actions.js` 取 `/api/page` 后整排插入。这些
内容晚于首帧到位时会把导航和正文整体往下顶（慢网下实测 CLS 约 0.047）。

机制：`core.js` 末尾挂载 `fw.bootTask(promise)` / `fw.bootReady()`。
各模块启动时把「首屏必须等它画完的异步任务」登记进去（账号与角色、
引用授权与图片授权、工具卡片、各页自己的列表）；等 `DOMContentLoaded`、
字体就绪（最多等 2.5 秒）、所有已登记任务落定（失败也算）后统一移除
`.fw-booting` 并加 `.fw-ready`。任务失败不会卡住放行；`load` 后 3 秒、
`DOMContentLoaded` 后 8 秒仍有强制放行兜底。闸门只在首次加载生效，
页面内的标签切换、弹窗、面板展开等交互不受影响。

### 主题

`data-theme` 为 `dark`/`light`/未设置时，用 `localStorage` 的偏好覆盖。
为其它值（如 `moonlight`）时视为特殊板式，主题固定，不读偏好。

### 窄屏判定

≤768px 算窄屏；触屏设备 ≤1024px 也算（覆盖手机横屏与平板）。
挂到 `window.fw.isNarrowViewport`，供其它模块复用。

### 侧栏初始状态

优先级：窄屏强制折叠 → `data-force-expand-sidebar` 强制展开 → 读
`localStorage`（未设置时默认折叠）。

### 前端表现

无 UI。它决定"刷新时有没有闪一下"。

---

## user-page/ — 用户页面交互（入口 88 行 + 15 个模块）

### 作用

用户主页的全部交互。**2026-12 之前是一个 2188 行的单文件**，一个外层 IIFE
里塞了五个面板，设置面板一段就占 1226 行。现在按面板拆到 `js/user-page/` 下，
入口 `js/user-page.js` 只剩调度。

| 文件 | 内容 |
|---|---|
| `user-page.js` | 入口：按序调用各面板的 bind，带幂等保护 |
| `user-page/context.js` | 共享 ctx（身份判定、目标用户、tabSize）+ `el()` + 注册表 |
| `user-page/follow.js` | 关注 / 取关按钮 |
| `user-page/tabs.js` | Tab 切换 |
| `user-page/messages.js` | 站内消息列表与已读 |
| `user-page/settings/index.js` | 设置面板门面 |
| `user-page/settings/profile.js` | 头像、简介、用户名与密码、输入型弹窗工厂 |
| `user-page/settings/appearance.js` | 明暗主题、自定义色、样式插件、缩进、框架 |
| `user-page/settings/account.js` | 邮箱、退出登录、注销账号 |
| `user-page/settings/notify.js` | 通知偏好 |
| `user-page/settings/site.js` | 重建反链（仅站长） |
| `user-page/settings/app.js` | 应用设置（更新设置 / 最小化到托盘 / 开机自启）：仅桌面应用且版本 ≥ 1.1.0-alpha 时显示 |
| `user-page/admin/index.js` | 管理面板门面 |
| `user-page/admin/warn.js` | 警告弹窗与警告记录 |
| `user-page/admin/punish.js` | 禁言 / 封禁 |
| `user-page/admin/roles.js` | 信任状态、接替站长 |

### 模块契约

每个模块导出 `bind(ctx)`，加载时只 `register` 不执行，执行顺序由入口决定。

`ctx` 是拆分前那些模块级变量的替身：`fw` / `data` / `isSelf` /
`isOwnerViewing` / `isAdminViewing` / `username` / `targetUserId` / `tabSize` / `el`。

两点必须注意：

- **`tabSize` 是可变共享状态**，设置面板改完要写回 `ctx.tabSize`。写局部变量
  的话别处读到的仍是旧值。
- **`data` 等需要在 bind 里显式解构**。拆成独立闭包后它们不再是自由可用的，
  漏了会抛 `ReferenceError`，而且只在走到那一段时才炸。ESLint 的 `no-undef`
  能抓住这类问题，`tests/unit/user-page-split.mjs` 也把它钉成了断言。

数据来自服务端注入的 `window.fw.userPageData`。

### 前端表现

**头像区**：头像 + 用户名（带角色标签）+ 关注按钮。点自己的头像可上传新头像。

**Tab 切换**：文章 / 留言 / 设置 三个标签（看自己时多「设置」）。

**设置面板**分段：

```
头像上传
个人简介编辑
用户名与密码
明暗主题        [暗色 ▾]
邮箱管理        [查看]（弹两层窗：列表 → 添加）
自定义颜色主题   [更改]（三视图取色器）
样式插件选择     [可搜索下拉]
Tab 缩进偏好
页面框架显示
消息通知偏好
[ 退出登录 ]
[ 注销账号 ]     ← 红色
```

**邮箱管理两层弹窗**：

第 1 层——已绑邮箱列表，一行一个，主邮箱带标签，左下角「添加邮箱」。

第 2 层——叠加在上面：

```
添加邮箱
[ 输入邮箱 ]  [ 获取验证码 ]
[ 输入验证码              ]
[ 确认 ]
```

**管理员面板**（有权限时）：

```
[警告] [禁言] [封禁] [警告记录]
[设为管理员] [设为信任] [接替站长]
```

**禁言/封禁弹窗**：选择时长（含「永久」仅站长可见）+ 理由，确认后提交。

**警告弹窗**：选警告等级 + 理由。

### 功能完整性

完整。缺陷处理得当：绑定邮箱成功后会 `fw.refreshUser()` 同步顶部状态。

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
| `functions/api/profile/users-list.js` | 返回体缺 `trusted` 字段 | 与上面回显问题配套 |
| `js/page-actions.js` | 整链只有 `console.error`，界面无提示 | 卡片区静默消失 |
| `js/account.js` | `isUserPage` 两支等价 | 注释误导（行为不变） |
| `js/account.js` | 登录弹窗无法用 Esc 关闭 | 只能点遮罩或取消 |
| `js/account.js` | 关闭弹窗时验证码倒计时不停 | 定时器泄漏 |
| `js/page-actions/author.js` | `data-external` 从未写入 | 死分支 |
| `sandbox/local--files.html` | 引用被 CSP 拦截的 unpkg 脚本 | 从未执行过，每次访问报错 |
| **`js/page-actions/rating.js`** | 折叠块里 `0` 分显示成 `✕` | 0 是真实评分，不该和"清空"混为一谈 |
| **`js/download-info.js`** | `updateBtnHtml` 在声明前使用（TDZ） | 详情页**从未渲染成功**，只显示「加载失败」 |
| **`js/download-info.js`** | 同一接口请求两次 | 冗余请求 + 可能二次覆盖渲染 |
| **`js/download-info.js`** | `html = \`...\`` 占位残留 | 把拼好的页面覆盖成字面量三个点 |
| **`js/list-page.js`** | `:scope >` 依赖 | Safari 14 以下抛错致整页无数据 |
| **`js/boot.js`** | 文档误判 `user` 无人使用 | 它由 Functions 动态生成，已加断言 |

# 附：已核实的非缺陷

| 位置 | 现象 | 为什么不是问题 |
|---|---|---|
| `page-actions.js:389,446` | 按钮未判空 | 同一函数内动态生成后才绑定 |
| `rename.js:90` | `titleInput` 未判空 | 三个分支都会建这个元素；`pathInput` 判空是因为草稿模式确实不建它 |
| `user-page/admin/warn.js:57,58` | 未判空 | 只在弹窗打开时调用，元素由弹窗 HTML 提供 |
| `sandbox*.js` 的 `fetch` | 无 `.catch` | 只是包装函数，调用方有处理 |
| 多处 `dup-listener` | 同名变量重复绑定 | 多是不同函数作用域里的同名局部变量 |
| `page-actions.js` 等 | `fetch` 看似无 `.catch` | `.catch` 在 Promise 链尾部，静态扫描看不到 |
| `list-page.js` | 看起来"标题没填充" | 路径必须匹配页面声明的 prefix（`region-smile-1.html`），不匹配才留 `[No Data]`——这是设计 |

# 附：全站 JS 的静态健康度

```
语法检查      33/33 通过
eslint        0 error，3 warning（均为既有的未使用变量）
```

三处 warning：

- `core.js:101` — `silent` 赋值后未使用
- `user-page/settings/appearance.js:92` — `ccSnapshot` 赋值后未使用
- `user-page/settings/appearance.js:114` — `saved` 赋值后未使用
