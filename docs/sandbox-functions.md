# 沙盒站功能说明

> 姊妹文档：[sandbox-ui.md](./sandbox-ui.md) —— 那一份写**长什么样**，
> 这一份写**能做什么、怎么做、边界在哪**。
>
> 所有结论都回代码核对过（`file:line` 可查）。行为契约部分另经
> `functions/api/draft/**` 逐文件审计。
>
> 当前状态：沙盒站已开放；仅下载站维护（`MAINTENANCE_SITES.download = true`）。
> 主站、职员站和杂项站也已开放；维护档位见 `functions/_lib/maintenance.js`。

---

# 一、沙盒站是什么

沙盒站是**创作草稿区**。它的产物不是"页面"，是**草稿**：
草稿存在 GitHub 的 `drafts/` 目录 + D1 的 `drafts` 表，
只有经过审核发布，才会变成主站的正式页面。

它和主站的根本区别：

| | 主站 | 沙盒站 |
|---|---|---|
| 内容在哪 | 仓库根目录的 HTML | `drafts/` 目录 |
| 索引在哪 | `pages` 表 | `drafts` 表 |
| 谁可见 | 全站访客 + 搜索引擎 | **所有人**（草稿是公开的，见 2.2） |
| 能否直接改正文 | 作者/站长 | 作者/站长 |
| 改完怎么上线 | 直接生效 | 必须走审核 |

## 1.1 四个页面各自的职责

| 页面 | 地址 | 干什么 |
|---|---|---|
| 沙盒站主页 | `/sandbox/index.html` | 新建草稿（页面 / 板式）、看个人统计、看最近更新 |
| 草稿搜索 | `/sandbox/search.html` | 列出全部草稿、关键字过滤、提交审核、删除 |
| 站内图片 | `/sandbox/local--files.html` | 看图、搜图、只看我的、上传图片（带授权信息） |
| 创作者教程 | `/sandbox/tutorial.html` | 纯文档，26 节写作教程 |

**教程只在沙盒站。** 主站**没有** `/tutorial` 这个页面，访问它就是正常的 404。

历史上主站中间件曾把 `/tutorial` 重写到 `sandbox/tutorial.html`，还要手动
把 canonical 掰回 `/tutorial`（否则会指向被 robots 禁止的 `/sandbox/tutorial`）。
2026-12-12 撤掉了这个重写：教程归属沙盒站，靠重写让主站看起来也有一份是假的。

配套改动：

- 主站 `sitemap.xml` 不再收录 `/tutorial.html`
- 新用户欢迎消息（主站发出、主站域渲染）改用**跨站绝对地址**
  `https://sandbox.<BASE_DOMAIN>/sandbox/tutorial`
- 沙盒站自己的侧栏与主页引导段仍写 `/tutorial`，靠子站的通用重写可达

---

# 二、生命周期：从新建到上线

```
        ┌──────────────────────────────────────────────┐
        │  1. 沙盒站主页填表 → POST /api/draft          │
        │     产出：drafts/xxx.html + drafts 表一行     │
        └──────────────────┬───────────────────────────┘
                           │
                           ▼
        ┌──────────────────────────────────────────────┐
        │  2. 编辑正文（桌面应用 / 插件 / 编辑器）       │
        │     POST /api/draft/content（整文件覆盖）      │
        │     每次保存会**自动撤回**待审记录             │
        └──────────────────┬───────────────────────────┘
                           │
                           ▼
        ┌──────────────────────────────────────────────┐
        │  3. 草稿列表点「提交审核」                     │
        │     POST /api/review/submit                   │
        │     产出：draft_reviews 一行 status='pending'  │
        │     drafts 表不动（它没有状态列）              │
        └──────────────────┬───────────────────────────┘
                           │
                           ▼
        ┌──────────────────────────────────────────────┐
        │  4. 审核员在 /review 通过                      │
        │     publishDraft：                            │
        │       写 <target>/xxx.html（GitHub）           │
        │       插 pages 表一行                          │
        │       **删掉** drafts/xxx.html 与 drafts 表行  │
        │     draft_reviews → 'approved'                │
        └──────────────────────────────────────────────┘
```

## 2.1 最关键的一条：发布是「搬家」，不是「改状态」

发布成功后：

- GitHub 上 `drafts/xxx.html` **被删除**，内容出现在 `<目标站>/xxx.html`
- D1 里 `drafts` 表那一行**被删除**，新增 `pages` 表一行
- 所以「已上线」的草稿**不再是草稿**，它从草稿列表里彻底消失

证据：`_lib/publish-draft.js:258`（普通草稿）、`:435-436`（板式的两条记录）
各调一次 `deleteDraft`。

**这是不可逆的。** 前端确认弹窗把这句话直接写给了用户
（`js/sandbox.js:101-106`）：

> 上线后草稿文件将移动到站点根目录，并出现在主站导航中。
> 注意：上线后无法通过沙盒站撤回，需要手动操作 GitHub。

## 2.2 草稿是公开的

`GET /api/draft` **不要求登录**，返回全量草稿列表
（`functions/api/draft/index.js:364-375` 的注释明确说明：

> 沙盒站的草稿是公开作品展示区，游客应当能点开任意一篇查看；
> 加鉴权会让展示区变成"看得到列表、点开全是 403"。

`_middleware.js:295-305` 也有一段相同的取舍说明：
**未发布内容因此对所有人可读。这是有意的取舍，不是疏漏。**

## 2.3 审核状态存在哪

审核状态**不在 `drafts` 表**，在 `draft_reviews`：

```
draft_reviews.status:  pending  →  approved / rejected
```

一张草稿可以有多条审核记录（每次提交一条，作者保存即撤回软的 pending）。
草稿列表想显示"这篇在审"，要查 `draft_reviews` 里有没有 `pending` 行，
不能指望 `drafts` 表里有个状态列跟着变。

**`drafts` 表已经没有状态列。** 它曾经有一列 `status`，但创建时就写死
`'revision'`、之后没有任何代码更新它，是个恒定的哑值。留着它已经误导过
两次统计（「待审」恒为 0、每张卡片都显示「修改中」），现已从表结构、
写入路径、API 响应和前端渲染里一并删除。判断状态的依据只剩真实位置：
草稿文件在 `drafts/` 就是修改中，`draft_reviews` 有 pending 行就是在审，
`pages` 表有行就是已发布。

## 2.4 保存即撤回审核

作者在草稿待审期间再次保存正文，`POST /api/draft/content` 会：

1. 删掉 `draft_reviews` 里该路径的 `pending` 记录
2. commit message 追加 ` [review withdrawn]`
3. 响应里返回 `withdrawnReview: true`

理由（源码注释）：撤回后审核员点「通过」会 404，不会误发布一份被改过的稿。

**顺序**：先验证文件存在，再撤审。反过来的话，文件已不存在时作者会收到
「草稿文件不存在」，但审核记录已经没了 —— 审核员队列里那条静默消失。

---

# 三、新建草稿

**入口**：沙盒站主页「新建页面」表单。
**接口**：`POST /api/draft`。

## 3.1 表单字段与后端契约

| 字段 | 类型 | 必填 | 后端规则 | 落库 |
|---|---|---|---|---|
| `type` | string | 否 | 只认**小写** `'theme'`；其余一切走页面分支 | 不入库，只决定分支 |
| `fileName` | string | **是** | 只填名字，**不能含点**；见 3.2 | `drafts.path` |
| `title` | string | **是** | 非空 | `drafts.title` |
| `tags` | string[] | 否 | ≤20 个、每个 ≤30 字、中文/字母/数字/下划线/连字符、不含保留字「旧」「保留」、不重复 | `drafts.tags` |
| `theme` | string | 否 | `^[a-z0-9-]+$`；`dark`/`light` 被**静默改写成 `''`** | `drafts.theme` |
| `target` | string | 否 | 五选一；**非 `main` 需站长** | `drafts.target_site` |
| `themeImage` | string | 板式必填 | 非空 | CSS 注释头 |
| `themeCategory` | string | 板式必填 | 非空 | CSS 注释头 + `pages.tags` |
| `themeDesc` | string | 否 | 无校验 | CSS 注释头 |
| `themeTitle` | string | 板式必填 | 非空 | CSS 注释头 + 两个 `drafts.title` |
| `themeSubtitle` | string | **板式必填** | 非空 | CSS 注释头 + 展示页副标题 |

**标题与副标题为什么必填**：空标题会退化成用文件名当标题，列表和搜索里
全是英文 slug，读者看不出这是什么页面。板式副标题同理 —— 它渲染在
展示页头部，缺了就是一行空白。

**按类型互斥**：页面分支**完全不读**五个 `theme*`；板式分支**完全不读**
`theme` 与 `target`（板式落库固定 `target_site='main'`）。
这是正式的契约，不是遗漏。

## 3.2 文件名规则

**只有一条**：用户只填「名字」，**不能含点**，后缀由系统自动加。

| 类型 | 用户输入 | 系统落库 |
|---|---|---|
| 页面 | `regions` | `drafts/regions.html` |
| 板式 | `moonlight` | `drafts/moonlight.css` |

**允许的字符**：小写字母、数字、连字符。

| 输入 | 结果 |
|---|---|
| 含中文 | `文件名不能包含中文` |
| 含大写 | `文件名不能包含大写字母` |
| 含下划线 | `文件名不能包含下划线 _` |
| 含点（`.html` / `.css` / 任何后缀） | `文件名不能包含点和后缀` |
| 其它字符（空格、斜杠、`..`） | `文件名只能包含小写字母、数字、连字符` |

后缀由系统按类型自动追加，用户只写名字。

## 3.3 冲突检查

创建前查两处（`index.js:622-630`）：

1. GitHub 上 `drafts/<name>` 已存在 → `409 同名草稿已存在`
2. D1 `drafts` 表已有该 path → `409 同名草稿已在索引中`

两处都查是因为可能不同步（例如上次创建在"文件已写、D1 未写"时失败）。

## 3.4 目标站（`target`）

**取值**：`main`（默认）、`sandbox`、`download`、`admin`、`other`
（`index.js:15` 的 `VALID_TARGETS`，与 `_lib/util.js:159` 的 `SUB_SITE_PREFIXES` 必须同步）。

**谁能设**：任何人都能设 `main`；**只有站长（`is_owner`）能设四个子站**
（`index.js:573-575`，否则 `403 只有站长可以指定子站`）。
前端据此只在站长登录时显示「目标站」那一行（`sandbox-home.js:43-59`）。

**设了之后不能改**：全仓没有任何修改 `target_site` 的接口。
要改只能删了重建，或直接改 D1。

**生效点**：`_lib/publish-draft.js:102-104` ——
`main` 写到根目录，其余写到 `<target>/` 前缀下。
非法值会被 `resolveTargetSite`（`:33-39`）`console.warn` 后回退 `main`。

## 3.5 迭代页（`xxx-partN`）的标签

**产品规则**：`xxx-part2` 与 `xxx` 共用同一套标签，因为它们是
"同一篇内容的第 2 页"。所以创建 part 页时，标签栏**不可编辑**。

**前端行为**（纯本地判断，不发请求）：

1. 文件名匹配 `^(.*?)-part(\d+)(?:\.(?:html?))?$` → 标签框置为只读
2. 标签框**变深**（背景压到 `--bg-body`、虚线边框、`not-allowed` 光标），
   表示"这栏不会生效"
3. **不清空、不报错**：用户之前已经填进标签框的内容原样保留
4. 提交时**静默丢弃**这些标签，落库的是 `tags: []`

第 3 条是刻意的：不要在用户敲字的过程中把内容抹掉，也不要弹错误打断他；
让他看到"框变深了"就是提示，提交时悄悄不带上即可。

**服务端只做两件事**：

- 主页面必须已发布，否则 `403 创建迭代页前，必须先发布主页面：<base>`
- 主页面作者必须是本人，否则 `403 迭代页只能由原页面作者创建`

标签共享最终由 `_lib/tag-share.js` 的 `syncGroupTags` 保证 ——
一旦有人对整组改标签，整组会被刷成一致。

## 3.6 板式草稿：一次创建产出两个文件

这是沙盒站最复杂的功能。选「板式」类型创建时，后端一次性生成：

| 文件 | 用途 | 谁能改 |
|---|---|---|
| `drafts/<id>.css` | 板式样式源码 | 作者（走 `/api/meta/theme-edit`） |
| `drafts/theme_<id>.html` | 展示页（给板式总览用） | **正文任何人不可编辑**，样式即 `drafts/<id>.css` |

并写**一条** `drafts` 记录：

- `drafts/theme_<id>.html` → `title = themeTitle + '（板式展示）'`，`tags = ['功能','板式']`

原先还有一个 `drafts/<id>.css.html` 预览页（`data-preset="theme-preview"`），
用来把 CSS 染成板式形状、供作者在浏览器里改样式。那个页面已删除：板式现在
直接在展示页上编辑，编辑器改的是 `drafts/<id>.css`，展示页只是它的一层壳。

**CSS 文件头的元数据**（`index.js:54-67`）以注释形式嵌入：

```css
/*
 * @theme-image: 图片名.jpg
 * @theme-category: 分类
 * @theme-desc: 描述
 * @theme-title: 主标题
 * @theme-subtitle: 副标题
 */
```

发布时由 `publish-draft.js:332-340` 反向解析回来。

**板式发布**（`publishTheme`，`publish-draft.js:347-457`）：

- `css/<id>.css`（正式样式表，全站可加载）
- 根目录 `theme_<id>.html`（展示页，内含指向 `/css/<id>.css` 的链接）
- `pages` 表一条记录：标题 `<themeTitle>板式`，tags `['功能','板式', <category>]`
- 删掉 2 个草稿文件与 1 条 `drafts` 记录

**✅ 已修复**：`api/meta/themes.js` 原先用 `/^theme-/`（连字符）解析，而发布
写入的是 `theme_`（下划线），导致**新发布的板式不会出现在板式总览页**。
现已统一为下划线，连字符兼容分支也已删除；历史展示页改名为
`theme_<id>.html`。详见 [backend-api.md](./backend-api.md)。

## 3.7 创建失败时的回滚：两条分支不对称

| 分支 | 回滚 | 后果 |
|---|---|---|
| **板式** | 完整 | 两个文件 + 一条 D1 记录同生共死（`index.js:444-541`） |
| **页面** | **完全没有** | `putFile` 成功后 `upsertDraft` 失败 → 孤儿文件（`index.js:634-654`） |

页面分支的死局：仓库里留下 `drafts/x.html`，D1 没有记录 →
列表看不到；重试被 `409 同名草稿已存在` 拦下；非站长连打开都被拒
（`content.js:27-30` 只允许站长读未索引草稿）→ **用户无法自愈**。

这就是 `index.js:436-443` 注释里描述、并在板式分支修掉的同一个死局，
页面分支原样保留。见缺陷 D-3。

---

# 四、草稿列表（`/sandbox/search.html`）

## 4.1 数据来源

`GET /api/draft` → **裸 JSON 数组**（不是 `{drafts:[...]}`）。

每项字段（`_lib/drafts.js:18-32`）：

```json
{
  "id": "draft-my-page",
  "path": "drafts/my-page.html",   // 注意：不带前导 /
  "title": "标题",
  "tags": ["区域"],
  "date": "2026-11-20 14:30",      // 注意：UTC，不是北京时间（缺陷 D-10）
  "author": "A_weixiao",
  "authorId": 1,
  "theme": "",
  "target": "main"
}
```

响应里**没有** `status` 字段 —— `drafts` 表已无状态列（见 2.3）。

排序：`ORDER BY date DESC`（新的在前）。

**降级**：接口挂了会回退到 `/json/drafts.json` 镜像，
并在页面顶部弹黄色警告条（`fw.fetchWithFallback`）。

## 4.2 搜索过滤

**纯前端**，200ms 防抖（`js/sandbox.js:306-315`）。

匹配范围（`:198-206`）：标题、路径、作者、标签 —— 四项拼起来转小写做子串匹配。

数量行变化：

- 无过滤：`共 4 个草稿`
- 有过滤：`匹配 1 / 4 个草稿`

## 4.3 卡片上能做什么

| 操作 | 条件 | 行为 |
|---|---|---|
| 点整卡 | 总是 | **新标签页**打开草稿（`window.open`，`sandbox.js:69-74`） |
| 提交审核 | 作者本人 | 弹确认框 → `POST /api/review/submit` |
| 删除 | 作者本人 | 弹危险确认框 → `POST /api/page/delete` |

**别人的草稿**：两个按钮都不渲染，只能点开看。
「已上线」不作为卡片状态存在：发布时草稿整行被删掉，它不会再出现在列表里。

## 4.4 提交审核

调 `POST /api/review/submit`，body `{path}`。
在 `draft_reviews` 写一行 `status='pending'`；`drafts` 表不动（它没有状态列）。

确认框文案、按钮中间态、成功/失败提示属于 UI，见
[sandbox-ui.md 6.6 / 6.7](./sandbox-ui.md)。

## 4.5 删除草稿

调 `POST /api/page/delete`（**不是** `/api/draft/delete` ——
草稿与页面共用同一个删除端点）。

它会一并删除：GitHub 上的草稿文件、`drafts` 表那一行、
以及 `draft_reviews` 里对应的审核记录。

确认框文案见 [sandbox-ui.md 6.6](./sandbox-ui.md)。

---

# 五、站内图片（`/sandbox/local--files.html`）

## 5.1 浏览与筛选

三个功能都在前端完成，不打接口：

- **按文件名过滤**：读输入框，立即过滤（无防抖）
- **只看我的**：按 `uploaderId` 过滤当前用户上传的
- **列数**：按容器宽自动算（`MIN_COL = 容器宽 < 600 ? 150 : 220`）

界面呈现（瀑布流、灯箱、数量行文案）见 [sandbox-ui.md 第三章](./sandbox-ui.md)。

## 5.2 上传流程

**两步**，这个顺序是产品行为：

1. 点「+ 上传」→ 只触发隐藏的 `<input type="file">`，**不弹窗**
2. 选完文件 → 才弹「补充图片授权信息」

前端本地校验（`local--files.html:559-570`）：

| 检查 | 结果 |
|---|---|
| 大于 5MB | 拦下，提示「图片不能超过 5MB」 |
| 不是图片 MIME | 拦下 |

授权协议取值为：
`CC BY-SA 4.0`、`CC BY 4.0`、`CC BY-NC 4.0`、`CC BY-NC-SA 4.0`、
`CC0 公有领域`、`公有领域`、`保留所有权利`、`原创`。

**联动规则**（`local--files.html:612-632`）：

- 选「原创」→ 作者与来源强制为本人 / 本站
- 选其它协议 + 勾「标记为原创」→ 同上
- 选其它协议 + 不勾 → 作者与来源可自由填写

弹窗字段与外观见 [sandbox-ui.md 6.10](./sandbox-ui.md)。

## 5.3 上传后的审核

图片**不是**直接上线的。`api/page/local--files.js` 的流程：

1. **AI 视觉审核**（`@cf/llava-hf/llava-1.5-7b-hf`）：判断色情、暴恐、血腥
2. AI 不可用、判定不安全、或是 SVG → 转**人工审核队列**
3. 通过后写入 `local--files/` 并记 `local_files` 表

SVG 之所以走人工而不是 AI：视觉模型看不了矢量代码，让 AI 判
「安全」等于直接放行一段可执行脚本。所以它跳过 AI、**不跳过审核**。

---

# 六、主页的数据来源

## 6.1 「我的」统计

`GET /api/meta/sandbox-stats` 返回：

```json
{
  "my": {
    "drafts": { "total": 3, "revision": 2, "pending": 1 },
    "published": 5
  },
  "recent": [ ... ]
}
```

`my` 只在**已登录**时非 null，由服务端按 `author_id = 当前用户` 统计。

四个数依次是：我的草稿（`total`）、修改中（`revision`）、
待审（`pending`）、已发布（`published`）。

**四个数都取真实情况，不读任何状态列**（`drafts` 表已无状态列，见 2.3）：

| 数 | 真实来源 |
|---|---|
| `total` | `drafts` 表里 `author_id = 我` 的行数 |
| `pending` | `draft_reviews` 里 `status='pending'` 且属于我的草稿数（按 `draft_path` 去重） |
| `revision` | `total - pending` |
| `published` | `pages` 表里 `author_id = 我` 的行数 |

统计口径与「文件在哪」完全对应：草稿还在 `drafts/` 就是修改中，
在 `draft_reviews` 里挂着 pending 就是在审，只剩 `pages` 表那行就是已发布。

## 6.2 「最近更新」

取全站最近 10 条草稿（`sandbox-stats.js:52-54` 的
`ORDER BY date DESC LIMIT 10`），**与登录状态无关** —— 它是全站数据，
未登录也应正常显示。

每条给：`path` / `title` / `author` / `authorId` / `date` / `status`。

其中 `status` 是**现算的**：`draft_reviews` 里有 pending 行给 `pending`，
否则给 `revision`。它不来自数据库里的某个列。

## 6.3 失败时的行为

接口失败必须给可见反馈，不能静默停在加载中。
具体呈现见 [sandbox-ui.md 问题 6](./sandbox-ui.md)。

---

# 七、权限矩阵

| 操作 | 未登录 | 普通用户 | 作者本人 | 站长 |
|---|---|---|---|---|
| 看草稿列表 | ✅ | ✅ | ✅ | ✅ |
| 点开任意草稿 | ✅ | ✅ | ✅ | ✅ |
| 新建草稿 | ❌ | ✅ | — | ✅ |
| 指定 `target` 为子站 | ❌ | ❌ | ❌ | ✅ |
| 编辑自己草稿正文 | ❌ | — | ✅ | ✅ |
| 编辑他人草稿正文 | ❌ | ❌ | ❌ | ✅ |
| 改自己草稿标题 | — | — | ✅ | ✅ |
| 提交审核 | ❌ | — | ✅ | ✅ |
| 删除自己草稿 | ❌ | — | ✅ | ✅ |
| 上传图片 | ❌ | ✅ | ✅ | ✅ |
| 删除他人草稿 | ❌ | ❌ | ❌ | ✅（走 `/api/page/delete`） |

**服务端的核心判定**：`record.authorId === user.id || user.is_owner`
（`content.js:18-39`、`rename.js`、`page/delete.js` 同形）。
`authorId` 为 `null` 时一律 fail-closed（拒绝）。

---

# 八、限流

草稿相关的写端点**都接了 `_lib/ratelimit.js`**（D1 固定窗口计数）：

| 端点 | 键 | 窗口 | 上限 | 理由 |
|---|---|---|---|---|
| `POST /api/draft` | `draft-create:<userId>` | 10 分钟 | 10 次 | 每次写 1~3 个 GitHub 文件，是最重的写操作 |
| `POST /api/draft/content` | `draft-save:<userId>` | 1 分钟 | 60 次 | 编辑器自动保存要留余量，但脚本会被拦 |
| `POST /api/draft/rename` | `draft-rename:<userId>` | 1 分钟 | 20 次 | 会改 D1 并触发镜像节流 |
| `POST /api/draft/list-name` | `draft-listname:<userId>` | 1 分钟 | 20 次 | 每次可能产生一次 GitHub commit |
| `POST /api/page/local--files` | `lfup:<userId>` | 24 小时 | 20 次 | 每次上传都要过 AI 视觉审核 |
| `POST /api/review/submit` | `review-submit:<userId>` | 1 分钟 | 10 次 | 写审核队列 + 给审核员发私信；站长调用还会直接发布 |
| `POST /api/page/delete` | `page-delete:<userId>` | 1 分钟 | 10 次 | 最不可逆：一次删掉文件、D1、评论、点赞、反链、审核记录 |
| `POST /api/page/tags` | `page-tags:<userId>` | 1 分钟 | 20 次 | 新标签写 `tag_reviews`，可被脚本刷出大量待审记录 |

超限一律返回 `429`，文案「操作过于频繁，请稍后再试」（创建那条是
「创建过于频繁，请稍后再试」）。

限流放在鉴权之后：只有登录用户才有 `userId` 可作限流键。

另外还有两层中间件在更外层兜底：

| 层 | 作用 | 位置 |
|---|---|---|
| 禁言/封禁 | 被封禁用户所有 POST 被 403 | `api/_middleware.js` |
| 邮箱惩罚 | 未绑邮箱梯度限制；`CONTENT_KEYS` 含 `/api/draft`、`/api/draft/content`、`/api/draft/rename` | `_lib/email-penalty.js` |
| CSRF | 写操作校验 Origin 同源 | `api/_middleware.js` |

**限流实现的一个已知特性**：`checkRateLimit` 在 D1 故障时**放行**
（`return { ok: true }`），宁可漏拦不可误拦。所以限流不是硬保障，
真正的成本上限来自 GitHub API 配额本身。

---

# 九、功能层面的缺陷

按影响排序。UI 层面见 [sandbox-ui.md 第七节](./sandbox-ui.md)，
端点层面见 [backend-api.md](./backend-api.md)。这里只列**功能逻辑**上的。

## 修复状态

| # | 缺陷 | 状态 |
|---|---|---|
| D-1 | 板式元数据可注入任意 CSS | ✅ 已修（`cssCommentSafe`） |
| D-2 | 板式创建不查已发布资源 | ✅ 已修（补 4 条冲突检查） |
| D-3 | 页面创建无回滚 | ✅ 已修（补 deleteFile 回滚） |
| D-4 | `tags` 零校验 | ✅ 已修（`validateTags`，与 `page/tags.js` 同口径） |
| D-5 | 草稿整文件覆盖无保护 | ✅ 已修（新增区段写入，浏览器内编辑器不再发整篇） |
| D-6 | 迭代页标签共享只靠前端 | ⏸ 待定（服务端补校验需先定"不一致时怎么办"） |
| D-7 | `.htm` 建了之后全废 | ✅ 已修（归一成 `.html`） |
| D-8 | 先删审核记录后验文件 | ✅ 已修（调整顺序） |
| D-9 | 编辑冲突报 500 | ✅ 已修（映射成 409） |
| D-10 | 草稿日期是 UTC | ✅ 已修（改用 formatBeijingDate） |

另外顺手修了三处不在上表但同属"明显 bug"的：
- `draft/meta` 缺 `tags` / `status` / `target` 字段（标签面板显示为空）
- `draft/index` 的页面创建分支用 `INSERT OR REPLACE`（会重置未列出的列）
- 两个日志端点的 `limit=-1` 会返回全表（SQLite 里负数等于不限量）


## D-1【高】板式的元数据可注入任意 CSS，绕开全部安全校验

- **位置**：`api/draft/index.js:54-67`（`buildThemeCss` 把 `meta.*` 原样插进
  CSS 注释）、`:404-412`（只判非空）
- **触发**：`themeTitle`（或 `themeCategory`/`themeDesc`/`themeSubtitle`）
  填 `*/ html,body{display:none!important} /*`
- **后果**：`/api/meta/theme-edit` 里那一整套拦截（`@import`、外部 `url()`、
  `display:none` + 核心类名、AI 检测）**在创建时全部被跳过**。
  审核通过后 `css/<id>.css` 变成正式全站样式表 → 可整站白屏。
  审核员看到的却是「⚠ 系统已通过安全扫描」。

## D-2【高】板式创建不查已发布资源 → 可覆盖官方板式

- **位置**：`index.js:419-430` 只查 `drafts/<id>.css`、`drafts/theme_<id>.html`、
  D1 记录，**不查** `css/<id>.css` 与 `theme_<id>.html`
- **触发**：任意登录用户用 `moonlight.css` 这个名字建板式，审核通过
- **后果**：`publishTheme` 直接覆盖线上 `css/moonlight.css`，
  并在 `pages` 里把展示页作者改成自己。普通页面有
  「目标目录已存在同名文件且内容不同」的保护（`publish-draft.js:132`），
  板式没有对应保护。

## D-3【高】页面创建无回滚 → 用户无法自愈的死锁

见 3.7。

## D-4【高】`tags` 零校验 → 绕过标签审核

> ✅ **已修**：`draft/index.js` 现在有 `validateTags()`，与 `page/tags.js`
> 同口径（20 个上限、30 字上限、字符白名单、保留字拦截、去重），
> 校验失败直接 400。下面记录的是修复前的状况。

- **位置**：`index.js:389`（`Array.isArray(body.tags) ? body.tags : []` 就这一句）
- **对照**：`api/page/tags.js:26-40` 有 `MAX_TAGS=20`、`MAX_TAG_LENGTH=30`、
  `TAG_CHAR_RE`、保留字样拦截、新标签走 `tag_reviews` 审核
- **后果**：可以传任意字符串、超长串、1000 个元素。发布时
  `publish-draft.js:156,178,199` 把它们**直接写进 `pages.tags`**，
  彻底绕开标签审核。

## D-5【已修】`POST /api/draft/content` 曾是无条件整文件覆盖

- **原位置**：`content.js:121-132`
- **原后果**：作者可以把模板骨架（侧栏、页头、页脚）整块删掉，
  塞任意内联 `<script>`。CSP 含 `'unsafe-inline'`，所以**发布后会执行**。
  唯一拦截是审核页的**建议性**警告，审核员可以无视。
- **修法**：新增区段写入（`style` / `editable` / `script`），浏览器内编辑器
  改用它；`content` 整篇覆盖仍保留给桌面应用与 VS Code 插件（它们的缓冲区
  本来就带骨架）。区段内容含 `html` / `head` / `body` 标签时拒绝写入。

  浏览器内编辑器不再发送整篇文件，所以它这条路已经不受 D-5 影响。但**接口
  本身仍接受 `content`**：直接 POST 一份 HTML 依然能抹掉骨架。要不要连这条
  也禁掉，取决于桌面应用能否改成区段写入 —— 留着是兼容，关掉才彻底。

## D-6【高】迭代页标签共享只由前端保证

见 3.5。直接调 API 可绕过。

## D-7【中】`.htm` 草稿能建但之后全废

见 3.2。建出来之后：保存 400、改标题 400、删除落到正式页面分支
（普通作者拿 403）、提交审核 400 —— 删不掉也改不了。

## D-8【中】保存时先删审核记录、后验证文件存在

- **位置**：`content.js:98-115`（删审核）早于 `:118`（验证文件）
- **后果**：文件已不存在时，作者收到「草稿文件不存在」，
  但审核记录已删 —— 审核员队列里那条静默消失。

## D-9【中】编辑冲突报成 500

- **位置**：`content.js:131` 用 `meta.sha` 做乐观锁，`:139-141` 的 catch
  只有 `safeErrorText` + 500
- **对照**：`page/content.js:386-390` 专门判 `ConflictError` → 409
- **后果**：两个标签页同时编辑，后保存的拿到 `500
  文件已被他人修改：drafts/x.html`。状态码错，且把内部路径回给了客户端。

## D-10【中】草稿日期是 UTC，页面日期是北京时间

- **位置**：`index.js:320-335` 的 `formatDate()` 用本地方法，
  而 Worker 运行在 UTC；对照 `_lib/util.js` 的 `formatBeijingDate`（固定 +8）
- **后果**：同一次发布，`drafts.date` 与 `pages.date` 差 8 小时。

---

# 十、与其它系统的接口

## 10.1 桌面应用 / VS Code 插件

它们编辑草稿走的是同一套端点：
`GET /api/draft/content` 读、`POST /api/draft/content` 写。

**区段契约**：草稿 HTML 使用 `<!-- STYLE_START/END -->` 与
`<!-- EDIT_START/END -->` 标记。历史 `SCRIPT_START/END` 标记仅用于清理旧脚本，
创作者自定义 JavaScript 已禁用。

`POST /api/draft/content` 收两种互斥的写法：

| 写法 | 请求体 | 语义 |
| --- | --- | --- |
| 完整覆盖 | `{ path, content }` | 整份文件写回，桌面应用与 VS Code 插件用 |
| 区段写入 | `{ path, style?, editable? }` | 读原文后按标记就地替换 |

区段写入是浏览器内编辑器的做法，也是**服务端强制的那一侧**：客户端只送
一段 CSS 或正文，骨架留在服务端，所以无论怎么改都动不到 head / 侧栏 /
页脚。文件没有对应标记时返回 400；区段内容里出现 `html` / `head` /
`body` 标签（会提前闭合骨架）同样返回 400。

完整写入和发布会经过服务端 HTML 清理：脚本元素（除站点 `/js/` 脚本外）、
事件处理器、危险 URL 与可执行嵌入内容会被移除；含非空 `script` 区段的
写入返回 400。草稿预览和带正文标记的页面还会收到额外 CSP，禁止内联脚本。
页面预设会自动加载 `fw-events.js`，创作者可用 `data-fw-on` 等声明式属性
实现折叠、滚动、复制、对话框、无障碍标签页与键盘交互，不需要自定义 JavaScript。

**样式自动包 `<style>`**：`STYLE_START` / `STYLE_END` 这对标记只圈出一段
空白，落在 `<head>` 里，浏览器不会把裸 CSS 当样式解析。所以写 `style`
字段时服务端会把你给的纯 CSS 包进 `<style>`；读回来时再剥掉，编辑器里
始终是纯 CSS。已经包过的内容会先剥再包，重复保存不会套出
`<style><style>`。

护栏会先剥掉 `/* */` 与 `<!-- -->` 注释再判断，所以注释里提一句
`/* 调一下 body 间距 */` 不会被误拦；把标签挤在注释边界上的写法仍然拦。

`GET` 除了 `content`（整份）还会拆好 `style` / `editable` 与边界标记返回；
历史 `script` 字段仅为兼容读取，不能写入非空脚本。

## 10.2 审核台（`admin.facesworld.gn0.cc`）

- 提交审核 → `draft_reviews` 一行 `pending`
- 审核员在 `/review` 看到队列
- 通过 → `review/decision.js` 调 `publishDraft` 或 `publishTheme`
- 驳回 → `draft_reviews.status = 'rejected'`，作者可改后重新提交

**审核员不能审自己的稿**（`review/decision.js:95-97`，站长除外）。

## 10.3 板式系统

板式草稿发布后成为正式板式，出现在：
- 板式总览页 `/themes`（`api/meta/themes.js`）
- 沙盒站新建表单的「板式」下拉（`sandbox-home.js:82-101`）

两处都按 `theme_<id>.html` 解析，与发布写入的名字一致（原先的连字符/
下划线不一致已修，见 3.6）。

---

# 附录：端点速查

| 端点 | 方法 | 权限 | 一句话 |
|---|---|---|---|
| `/api/draft` | GET | 公开 | 全部草稿（裸数组） |
| `/api/draft` | POST | 登录 | 新建草稿或板式 |
| `/api/draft/content` | GET | 作者/站长 | 读草稿原文 |
| `/api/draft/content` | POST | 作者/站长 | 整文件覆盖保存（自动撤审） |
| `/api/draft/meta` | GET | 公开 | 草稿元数据 |
| `/api/draft/rename` | POST | 作者/站长 | 只改标题，不改文件名 |
| `/api/draft/list-name` | POST | 登录 | 总览显示名（遗留接口） |
| `/api/review/submit` | POST | 作者 | 提交审核 |
| `/api/page/delete` | POST | 作者/站长 | 删除草稿或页面 |
| `/api/meta/sandbox-stats` | GET | 公开 | 个人统计 + 最近更新 |
| `/api/page/local--files` | GET | 公开 | 图片列表 |
| `/api/page/local--files` | POST | 登录 | 上传图片（走审核） |
| `/api/meta/themes` | GET | 公开 | 板式列表 |
