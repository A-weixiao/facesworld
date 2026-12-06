# 沙盒站功能说明

> 姊妹文档：[sandbox-ui.md](./sandbox-ui.md) —— 那一份写**长什么样**，
> 这一份写**能做什么、怎么做、边界在哪**。
>
> 所有结论都回代码核对过（`file:line` 可查）。行为契约部分另经
> `functions/api/draft/**` 逐文件审计。
>
> 当前状态：沙盒站整站 503（`MAINTENANCE_SITES.subs = true`）。
> 本文描述的是**维护解除后**的功能。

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

主站 `/tutorial` 会重写到 `sandbox/tutorial.html`（`_middleware.js:338-348`），
所以教程有两个入口，但**只有一份内容**。

---

# 二、生命周期：从新建到上线

```
        ┌──────────────────────────────────────────────┐
        │  1. 沙盒站主页填表 → POST /api/draft          │
        │     产出：drafts/xxx.html + drafts 表一行     │
        │     status = 'revision'                       │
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
        │     ⚠️ drafts.status 不变，仍是 'revision'     │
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

## 2.3 `status` 字段的真相

⚠️ 这一条最容易写错，务必看清：

**`drafts.status` 只有一个真实取值：`'revision'`。**

写入点只有四处，全部是 `'revision'`：
`api/draft/index.js:494`（板式预览页）、`:506`（板式展示页）、
`:647`（普通草稿）、`api/page/edit-copy.js:97`（编辑副本）。

**`pending` 与 `ready` 没有任何写入点**（全仓 `UPDATE drafts SET status` 零处）。
它们只是前端**只读的展示词汇**：

| 值 | 前端显示 | 谁写的 |
|---|---|---|
| `revision` | 修改中 | 创建时写入（唯一真实值） |
| `pending` | 待审 | **无人写**，只在 `js/sandbox.js:41-45` 的映射表里 |
| `ready` | 可上线 / 已上线 | **无人写**，同上 |

**审核状态不在 `drafts.status`，在 `draft_reviews.status`**：

```
draft_reviews.status:  pending  →  approved / rejected
```

所以草稿列表里看到的「修改中」**不代表"没提交审核"** ——
它只表示"这是一份草稿"。提交过审核的草稿，列表上**依然显示「修改中」**。

⚠️ 这就是问题 7（两套文案）的根因：`js/sandbox.js` 的映射表里有三个值，
但数据库里只会出现一个。详见 [sandbox-ui.md 问题 7](./sandbox-ui.md)。

## 2.4 保存即撤回审核

作者在草稿待审期间再次保存正文，`POST /api/draft/content` 会：

1. 删掉 `draft_reviews` 里该路径的 `pending` 记录（`content.js:98-115`）
2. commit message 追加 ` [review withdrawn]`
3. 响应里返回 `withdrawnReview: true`

理由（源码注释）：撤回后审核员点「通过」会 404，不会误发布一份被改过的稿。

**注意**：这个删除发生在**验证文件存在之前**（`content.js:98` 早于 `:118`）。
如果文件已被删除，作者会收到「草稿文件不存在」，但审核记录已经没了 ——
审核员队列里那条静默消失。见缺陷 D-8。

---

# 三、新建草稿

**入口**：沙盒站主页「新建页面」表单。
**接口**：`POST /api/draft`。

## 3.1 表单字段与后端契约

| 字段 | 类型 | 必填 | 后端规则 | 落库 |
|---|---|---|---|---|
| `type` | string | 否 | 只认**小写** `'theme'`；其余一切走页面分支 | 不入库，只决定分支 |
| `fileName` | string | **是** | 见 3.2 | `drafts.path` |
| `title` | string | 否 | **无长度上限、无字符限制** | `drafts.title` |
| `tags` | string[] | 否 | **完全不校验**（见缺陷 D-4） | `drafts.tags` |
| `theme` | string | 否 | `^[a-z0-9-]+$`；`dark`/`light` 被**静默改写成 `''`** | `drafts.theme` |
| `target` | string | 否 | 五选一；**非 `main` 需站长** | `drafts.target_site` |
| `themeImage` | string | 板式必填 | 仅判非空 | CSS 注释头 |
| `themeCategory` | string | 板式必填 | 仅判非空 | CSS 注释头 + `pages.tags` |
| `themeDesc` | string | 否 | 无校验 | CSS 注释头 |
| `themeTitle` | string | 板式必填 | 仅判非空 | CSS 注释头 + 两个 `drafts.title` |
| `themeSubtitle` | string | 否 | 无校验 | CSS 注释头 + 展示页副标题 |

**按类型互斥**：页面分支**完全不读**五个 `theme*`；板式分支**完全不读**
`theme` 与 `target`（板式落库固定 `target_site='main'`）。
这是正式的契约，不是遗漏 —— 但会造成"前端发了后端静默丢弃"的困惑。

## 3.2 文件名的三套规则

⚠️ 前端与后端、以及后端内部各端点，**规则并不统一**。

**用户能输入什么**（前端 `js/sandbox-home.js:265-298` + 后端 `index.js:561-566`）：

| 检查 | 前端文案 | 后端文案 |
|---|---|---|
| 为空 | 请填写文件名 | 缺少文件名 |
| 含中文 | 文件名不能包含中文 | （后端不单独判，走"文件名不合法"） |
| 含大写 | 文件名不能包含大写字母，请改用小写 | 同上 |
| 含下划线 | 文件名不能包含下划线 _（系统保留字符） | 文件名不能包含下划线 _ |
| 后缀不对 | 页面文件名格式：小写字母、数字、连字符 + .html | 文件名不合法 |

**后端真实正则**：

- 页面：`^[a-z0-9-]+(\.[a-z0-9]+)?$`（`index.js:562`）
- 板式：`^[a-z0-9-]+\.css$`（`index.js:395`）

**下划线为什么被禁**：它是系统保留字符，用于 `old-`、`trimmed-`、`_edit_`
（`index.js:560` 注释）。系统生成的文件名自己用下划线，用户不能。

**后缀的处理有个坑**（`index.js:583-591`）：

| 用户输入 | 实际落库 | 说明 |
|---|---|---|
| `x.html` | `drafts/x.html` | 正常 |
| `x` | `drafts/x.html` | 自动补 |
| `x.md` | `drafts/x.html` | **静默改名**（旧客户端兼容） |
| `x.css` | `drafts/x.css.html` | 变成板式预览页的形状 |
| **`x.htm`** | **`drafts/x.htm`** | ⚠️ 漏网，之后所有端点都不认（缺陷 D-7） |
| `x.b.html` | 拒绝 | 多段扩展名 |
| `a/b`、`../x` | 拒绝 | 路径分隔符 |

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

## 3.5 迭代页（`xxx-partN.html`）的标签继承

**产品规则**：`xxx-part2.html` 与 `xxx.html` 共用同一套标签，
因为它们是"同一篇内容的第 2 页"。

**前端实现了完整防护**（`sandbox-home.js:164-254, 350-370`）：

1. 文件名匹配 `^(.*?)-part(\d+)\.(html?)$` → 触发检测（防抖 300ms）
2. 去 `/api/page?path=/<base>.html` 查主页面
3. 主页面存在 → 标签框**只读**，自动填入主页面标签，提示
   「与主页面「regions」共用标签，自动继承，不可修改」
4. 主页面不存在 → 仍只读但清空，提示
   「主页面「ghost」尚不存在，请先创建主页面再建迭代页」，
   点创建会被拦下

**⚠️ 服务端只做两件事**（`index.js:594-605`）：

- 主页面必须已发布，否则 `403 创建迭代页前，必须先发布主页面：<base>`
- 主页面作者必须是本人，否则 `403 迭代页只能由原页面作者创建`

**服务端不校验标签是否与主页面一致**，直接落库用户传来的 `tags`。
所以**标签共享完全由前端保证**，绕过前端直接调 API 可以造出不一致的 part 页。

补救：一旦有人对整组改标签，`_lib/tag-share.js:68-93` 的 `syncGroupTags`
会把整组刷成一致的。但**新建时不会触发同步**。

## 3.6 板式草稿：一次创建产出三个文件

这是沙盒站最复杂的功能。选「板式」类型创建时，后端一次性生成：

| 文件 | 用途 | 谁能改 |
|---|---|---|
| `drafts/<id>.css` | 板式样式源码 | 作者（走 `/api/meta/theme-content`） |
| `drafts/<id>.css.html` | 预览页（`data-preset="theme-preview"`） | 作者 |
| `drafts/theme_<id>.html` | 展示页（给板式总览用） | **任何人不可编辑** |

并写**两条** `drafts` 记录：

- `drafts/<id>.css.html` → `title = themeTitle`，`tags = []`
- `drafts/theme_<id>.html` → `title = themeTitle + '（板式展示）'`，`tags = ['功能','板式']`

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
- 删掉 3 个草稿文件与 2 条 `drafts` 记录

**⚠️ 已知断裂**：`api/meta/themes.js:57` 用 `/^theme-/`（连字符）解析，
而发布写入的是 `theme_`（下划线）→ **新发布的板式不会出现在板式总览页，
也不出现在沙盒站的板式下拉里**。详见 [backend-api.md](./backend-api.md)。

## 3.7 创建失败时的回滚：两条分支不对称

| 分支 | 回滚 | 后果 |
|---|---|---|
| **板式** | 完整 | 三个文件 + 两条 D1 记录同生共死（`index.js:444-541`） |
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
  "status": "revision",
  "author": "A_weixiao",
  "authorId": 1,
  "theme": "",
  "target": "main"
}
```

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
| 提交审核 | 作者本人 且 `status !== 'ready'` | 弹确认框 → `POST /api/review/submit` |
| 删除 | 作者本人 | 弹危险确认框 → `POST /api/page/delete` |

**别人的草稿**：两个按钮都不渲染，只能点开看。
**`status` 为 `ready` 的卡片**：不显示提交按钮，显示绿字「已上线」（不可点）。

⚠️ 由于 `status` 永远是 `revision`（见 2.3），「已上线」这个分支
**在真实数据上永远不会出现**。它是死分支。

## 4.4 提交审核

确认框文案（`sandbox.js:101-106`）：

```
标题：提交审核
上线后草稿文件将移动到站点根目录，并出现在主站导航中。

注意：上线后无法通过沙盒站撤回，需要手动操作 GitHub。
```

确认后 `POST /api/review/submit`，body `{path}`。

成功提示（`:121-126`）：

```
标题：成功
已提交：drafts/entity-1.html

Cloudflare Pages 正在重新部署，约 1 分钟后访问主站即可看到。
```

**注意这句话与实际不符**：提交审核只是进了审核队列，**还没有发布**，
Pages 不会因为"提交审核"而重新部署。真正触发部署的是审核通过。

## 4.5 删除草稿

确认框文案（`sandbox.js:150-157`）：

```
标题：删除草稿
确定删除草稿《实体 -1》？

草稿文件会被永久删除，无法恢复。

如果该草稿有对应的审核记录，也会一并清除。
```

确认后 `POST /api/page/delete`（**不是** `/api/draft/delete`，草稿与页面的删除共用一个端点）。

成功 → 「草稿已删除。」并重新加载列表。

---

# 五、站内图片（`/sandbox/local--files.html`）

## 5.1 浏览

- 瀑布流，列数按容器宽自动算（`MIN_COL = 容器宽<600 ? 150 : 220`）
- 点图 → 开灯箱看原图
- 搜索框按**文件名**过滤（前端，立即生效无防抖）
- 「只看我的」→ 只显示自己上传的，数量行变 `只看我的 — 2 / 3 张`

## 5.2 上传流程（两步）

**第一步：点「+ 上传」** —— 不会弹窗，只是触发隐藏的 `<input type="file">`。

选文件那一刻先做本地校验（`local--files.html:559-570`）：

| 检查 | 提示 |
|---|---|
| 大于 5MB | 「图片不能超过 5MB」（warn 弹窗） |
| 不是图片 MIME | 对应提示 |

**第二步：选完文件弹出「补充图片授权信息」**：

| 字段 | 默认值 | 说明 |
|---|---|---|
| 图片名称 | 去扩展名的文件名 | 必填，为空提示「图片名称不能为空」 |
| 作者 | 当前用户名 | 选「原创」时只读 |
| 授权协议 | `CC BY-SA 4.0` | 九选一下拉 |
| 标记为原创并自动生成来源链接 | 勾选 | 勾上时作者与来源链接都只读 |
| 来源链接 | `本站域名/local--files/<文件名>` | 选原创时自动填并只读 |
| 备注（可选） | 空 | — |

**授权协议九项**：`CC BY-SA 4.0`、`CC BY 4.0`、`CC BY-NC 4.0`、
`CC BY-NC-SA 4.0`、`CC0 公有领域`、`公有领域`、`保留所有权利`、`原创`。

**联动规则**（`local--files.html:612-632`）：

- 选「原创」→ 隐藏"标记为原创"开关，作者与来源强制为本人/本站
- 选其它协议 + 勾"标记为原创" → 同上
- 选其它协议 + 不勾 → 作者与来源可自由填写

确认后 `POST /api/page/local--files`，按钮变「上传中…」。

## 5.3 上传后的审核

图片不是直接上线的。`api/page/local--files.js` 会走：

1. **AI 视觉审核**（`@cf/llava-hf/llava-1.5-7b-hf`）：判断色情、暴恐、血腥
2. AI 不可用或判定不安全 → 转**人工审核队列**
3. 通过后写入 `local--files/` 并记 `local_files` 表

⚠️ **SVG 直接跳过 AI 审核**（`local--files.js:44-45` 的
`if (mimeType === 'svg+xml') return { safe: true }`）→ 不过 AI 也不过人工，
直接上线。这是同源存储型 XSS 通道，见 [backend-api.md](./backend-api.md)。

---

# 六、主页的两个数据块

## 6.1 「我的」统计卡

`GET /api/meta/sandbox-stats` 的 `my` 部分：

```json
{
  "my": {
    "drafts": { "total": 3, "revision": 2, "pending": 1, "ready": 0 },
    "published": 5
  },
  "recent": [ ... ]
}
```

四个数字依次是：**我的草稿**（total）、**修改中**（revision）、
**待审**（pending）、**已发布**（published）。

⚠️ 由于 `drafts.status` 只有 `revision`（见 2.3），
实际渲染结果固定是「N / N / 0 / M」—— **「待审」永远是 0**。

## 6.2 「最近更新」

取全站最近 10 条草稿（`sandbox-stats.js:52-54` 的
`ORDER BY date DESC LIMIT 10`），每条显示标题、状态徽章、作者、日期。

⚠️ 它叫「最近更新」但**只在登录后显示**（`sandbox/index.html:489-495`
在未登录时把整块 `hidden`）—— 而这明明是**全站**数据，不是"我的"。

## 6.3 接口失败时的行为

`if (!res.ok || !res.data) return;`（`sandbox/index.html:504`）——
失败时直接返回，**不更新 UI**，两个区块永久停在「正在加载…」，
也没有任何错误提示。见缺陷 D-6（UI 文档问题 6）。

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

# 八、限流现状

⚠️ **`functions/api/draft/**` 五个端点全部没有限流。**

`_lib/ratelimit.js` 存在且被登录、注册、评分、上传、改名等 11 处调用，
但草稿相关端点**一处都没用**。

间接约束只有三层中间件：

| 层 | 作用 | 位置 |
|---|---|---|
| 禁言/封禁 | 被封禁用户所有 POST 被 403 | `api/_middleware.js:205-215` |
| 邮箱惩罚 | 未绑邮箱梯度限制；`CONTENT_KEYS` 含 `/api/draft`、`/api/draft/content`、`/api/draft/rename` | `_lib/email-penalty.js:71-80` |
| CSRF | 写操作校验 Origin 同源 | `api/_middleware.js:177-196` |

**后果**：脚本可以无上限地 `POST /api/draft`（每次换个 fileName），
每次都消耗 GitHub Contents API 配额。没有"每用户草稿数上限"这类业务约束。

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
| D-4 | `tags` 零校验 | ⏸ 待定（要做校验就得同时决定标签审核策略） |
| D-5 | 草稿整文件覆盖无保护 | ⏸ 待定（草稿本就该允许改骨架，属设计） |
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
- **后果**：`/api/meta/theme-content` 里那一整套拦截（`@import`、外部 `url()`、
  `display:none` + 核心类名、AI 检测）**在创建时全部被跳过**。
  审核通过后 `css/<id>.css` 变成正式全站样式表 → 可整站白屏。
  审核员看到的却是「⚠ 系统已通过安全扫描」。

## D-2【高】板式创建不查已发布资源 → 可覆盖官方板式

- **位置**：`index.js:419-430` 只查 `drafts/<id>.css`、`drafts/<id>.css.html`、
  D1 记录，**不查** `css/<id>.css` 与 `theme_<id>.html`
- **触发**：任意登录用户用 `moonlight.css` 这个名字建板式，审核通过
- **后果**：`publishTheme` 直接覆盖线上 `css/moonlight.css`，
  并在 `pages` 里把展示页作者改成自己。普通页面有
  「目标目录已存在同名文件且内容不同」的保护（`publish-draft.js:132`），
  板式没有对应保护。

## D-3【高】页面创建无回滚 → 用户无法自愈的死锁

见 3.7。

## D-4【高】`tags` 零校验 → 绕过标签审核

- **位置**：`index.js:389`（`Array.isArray(body.tags) ? body.tags : []` 就这一句）
- **对照**：`api/page/tags.js:26-40` 有 `MAX_TAGS=20`、`MAX_TAG_LENGTH=30`、
  `TAG_CHAR_RE`、保留字样拦截、新标签走 `tag_reviews` 审核
- **后果**：可以传任意字符串、超长串、1000 个元素。发布时
  `publish-draft.js:156,178,199` 把它们**直接写进 `pages.tags`**，
  彻底绕开标签审核。

## D-5【高】`POST /api/draft/content` 是无条件整文件覆盖

- **位置**：`content.js:121-132`
- **对照**：`api/page/content.js:198-252` 会拒绝空内容、拒绝丢标记、
  拒绝"原文有标记却整篇覆盖"
- **后果**：作者可以把模板骨架（侧栏、页头、页脚）整块删掉，
  塞任意内联 `<script>`。CSP 含 `'unsafe-inline'`，所以**发布后会执行**。
  唯一拦截是审核页的**建议性**警告，审核员可以无视。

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

**区段契约**：草稿 HTML 有 `<!-- STYLE_START/END -->`、`<!-- EDIT_START/END -->`、
`<!-- SCRIPT_START/END -->` 三对标记。编辑器只改区段，
但**服务端的 `draft/content` 不强制这条**（整文件覆盖，见 D-5）——
区段保护只在 `page/content.js` 那一侧成立。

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

⚠️ 两处都因 `theme-` / `theme_` 正则不匹配而**取不到新板式**，
见 D-1 之外的已知断裂。

---

# 附录：端点速查

| 端点 | 方法 | 权限 | 一句话 |
|---|---|---|---|
| `/api/draft` | GET | 公开 | 全部草稿（裸数组） |
| `/api/draft` | POST | 登录 | 新建草稿或板式 |
| `/api/draft/content` | GET | 作者/站长 | 读草稿原文 |
| `/api/draft/content` | POST | 作者/站长 | 整文件覆盖保存（自动撤审） |
| `/api/draft/meta` | GET | 公开 | 草稿元数据（缺 tags/status） |
| `/api/draft/rename` | POST | 作者/站长 | 只改标题，不改文件名 |
| `/api/draft/list-name` | POST | 登录 | 总览显示名（遗留接口） |
| `/api/review/submit` | POST | 作者 | 提交审核 |
| `/api/page/delete` | POST | 作者/站长 | 删除草稿或页面 |
| `/api/meta/sandbox-stats` | GET | 公开 | 个人统计 + 最近更新 |
| `/api/page/local--files` | GET | 公开 | 图片列表 |
| `/api/page/local--files` | POST | 登录 | 上传图片（走审核） |
| `/api/meta/themes` | GET | 公开 | 板式列表（有正则断裂） |
