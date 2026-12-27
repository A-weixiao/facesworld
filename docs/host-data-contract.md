# 宿主数据契约

服务端渲染页面时，有些数据无法写进静态 HTML —— 它们取决于当前访客是谁
（是不是本人、有没有管理权限、缩进偏好多少）。这类数据由服务端在渲染
页面时以 `<script>` 注入到 `window.fw` 上，前端脚本读取后决定行为。

这份文档记录**每一个注入点**：谁注入、在哪注入、谁读、字段怎么对应，
以及那条最容易踩的时序约束。

---

# 一、总览

| 注入名 | 注入方 | 读取方 | 用途 |
|---|---|---|---|
| `fw.userPageData` | `functions/users/[uid].js` | `js/user-page/` 各面板 | 用户主页的身份判定与偏好 |

目前只有这一个真正的"渲染期数据注入"。其余 `window.fw.xxx` 都是
模块间挂函数（`fw.esc`、`fw.ui`、`fw.getCurrentUser` 等），不属于契约范畴。

---

# 二、时序约束（最容易踩的一条）

**注入必须排在 `boot.js` 之前。**

```
functions/users/[uid].js

  <script>window.fw.userPageData = {...}</script>   ← 必须在前
  <script src="/js/boot.js" data-preset="user"></script>
  <script src="/js/color-picker.js"></script>
```

原因：`boot.js` 用 `document.write` **同步**插入全部模块并立即执行。
`user-page` 的入口在那一刻就会读 `userPageData` 来决定绑哪些面板。
如果数据排在 `boot.js` 后面，模块读到的是 `undefined`：

- `isSelf` 变成 `false`
- 消息、设置、管理三个面板**全部不绑**
- **不报任何错**

页面结构看起来完全正常，只是那些面板点了没反应。这类静默失效很难
从现象反推原因，所以顺序是硬约束。

`tests/unit/user-page-load-order.mjs` 会校验模板里的实际顺序，改错就红。

## 另外：不要重复引 `user-page.js`

`boot.js` 的 `user` 预设里已经包含它。模板里再写一行
`<script src="/js/user-page.js">` 会让入口执行两次、面板绑两遍
（点一次关注发两次请求）。历史上确实这么写过，拆模块时才发现。

---

# 三、`fw.userPageData` 字段表

由 `functions/users/[uid].js` 注入，由 `js/user-page/context.js` 的
`hydrate()` 读进共享 `ctx`。

## 3.1 身份判定

| 字段 | 类型 | 含义 | 读取位置 |
|---|---|---|---|
| `isSelf` | boolean | 访客是不是这个主页的主人 | `ctx.isSelf`，决定绑消息 / 设置面板 |
| `isOwnerViewing` | boolean | 访客是站长且不是本人 | `ctx.isOwnerViewing`，决定绑管理面板 |
| `isAdminViewing` | boolean | 访客是管理员且不是本人 | `ctx.isAdminViewing`，同上 |

三者都是**服务端算好的权威值**，前端不再推导。角色信息若在前端重新
判断，会和实际权限产生不一致 —— 服务端已经知道了，没必要再算一遍。

## 3.2 目标用户

| 字段 | 类型 | 含义 |
|---|---|---|
| `username` | string | 主页主人的用户名 |
| `userId` | number | 主页主人的 UID |

`userId` 有多种用途：关注接口的 `targetId`、警告与处罚接口的 `userId`。
为空时关注模块不会发请求（否则会请求 `targetId=undefined` 拿到 400）。

## 3.3 偏好与资料

| 字段 | 类型 | 含义 | 读取位置 |
|---|---|---|---|
| `tabSize` | number | Tab 缩进偏好，1~12 | `ctx.tabSize`，设置面板可改 |
| `bio` | string | 个人简介原文（可能是 HTML） | `profile.js` 简介编辑器 |
| `bio_css` | string | 简介的高级模式 CSS | `profile.js` 同上 |

`tabSize` 是**可变**状态：设置面板改完之后要写回 `ctx.tabSize`，
其它地方读的是 `ctx` 上那个值。服务端值只在这个字段还不是数字、
或者仍是默认值 2 时采用 —— 避免覆盖用户刚改完的偏好。

## 3.4 通知偏好

| 字段 | 类型 | 含义 |
|---|---|---|
| `notifyLike` | boolean | 是否接收点赞通知 |
| `notifyReply` | boolean | 是否接收回复通知 |
| `notifyMention` | boolean | 是否接收提及通知 |

读取方式是 `bindNotifySelect(selectId, key, payloadKey)` 里用
`data[key]` 动态取，所以**静态搜索 `notifyLike` 只能找到一处**（第 57 行
那个调用参数），不要因为搜不到就以为没人用。

关闭某类通知后，该类型消息仍会写进消息列表，只是未读数不计入。

## 3.5 死字段：`emailBound` / `emailCount` / `emailMasked`

这三个字段**当前没有任何前端代码读取**。它们曾经是有效的，后来邮箱
绑定状态改由 `/api/account/bootstrap` 下发（`fw.getCurrentUser().emailBound`），
用户页这份就成了遗留。

保留它们目前没有害处，但也**不要以为改了会被用上**。真要清理的话，
连同 `[uid].js` 里那三行一起删，别只删一边。

## 3.6 GitHub 账号关联

| 字段 | 类型 | 含义 | 读取位置 |
|---|---|---|---|
| `githubLinked` | boolean | 当前用户是否已关联 GitHub 账号 | `settings/account.js`，控制是否显示 GitHub 重新验证操作 |

该字段只在查看自己的主页时查询并注入；查看他人主页时为 `false`。
它只用于决定是否展示重新验证入口，不代替 OAuth 回调中的服务端账号与会话校验。

---

# 四、字段名映射要注意的地方

服务端和前端对同一个概念有时用不同的名字，转换发生在注入处：

| 数据库 / 服务端 | 注入字段 | 说明 |
|---|---|---|
| `user.tab_size` | `tabSize` | 下划线转驼峰，注入时手工转换 |
| `user.notify_like !== 0` | `notifyLike` | 布尔化：NULL 与 0 都算关闭 |
| `user.bio_css` | `bio_css` | 保持原样，前端也读 `bio_css` |

`bio_css` 是这条链上唯一的例外 —— 其它都转了驼峰，它没转。理由是前端
一直这么读，改名的收益小于风险。**新增字段时请按驼峰走**，别跟着它学。

---

# 五、新增注入数据的检查清单

1. **注入位置**：必须在 `boot.js` 之前，且在 `window.fw` 初始化之后
   （模板里那句 `window.fw = window.fw || {}` 要保留）
2. **字段名**：驼峰；与数据库列名的映射写在注入处，别让前端去猜
3. **空值语义**：布尔字段用 `!== 0` 之类的显式比较，不要指望服务端一定给 `true`
4. **读取侧**：在 `js/user-page/context.js` 的 `hydrate()` 里读进 `ctx`，
   不要让各面板自己去翻 `window.fw.userPageData` —— 那样字段名会散落各处
5. **写进本文档**，包括"注入了但没人读"这种
6. 跑 `node tests/unit/user-page-load-order.mjs`

---

# 六、相关的其它数据通道

不是注入，但容易和上面混起来：

| 通道 | 说明 |
|---|---|
| `GET /api/account/bootstrap` | 登录态、角色、`emailBound`、`stylePluginId`。前端缓存为 `fw.getCurrentUser()`。**用户页的邮箱状态实际来自这里**，不是 `userPageData` |
| `fw.rolesReady` | 一个 Promise，角色信息加载完才 resolve。依赖角色的逻辑要 await 它 |
| `fw.stylePluginId` | 当前启用的 CSS 插件 id，`bootstrap` 下发 |

区分要点：`userPageData` 是**这个页面关于被访问者的信息**，
`bootstrap` 是**当前访客自己的信息**。两者在本人访问自己主页时会重叠，
但来源不同，改一处不会影响另一处。
