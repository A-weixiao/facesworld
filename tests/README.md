# E2E 测试

Face's World 维基的端到端测试套件。基于 [Playwright](https://playwright.dev/)。

## 快速开始

### 一次性准备

1. **建测试账号**：浏览器打开 `https://facesworld.pages.dev`，注册 `e2e_runner`。
   密码存到你的密码管理器。

2. **配 GitHub Secrets**：仓库 → Settings → Secrets and variables → Actions → New secret

   | Name | 值 |
   |------|-----|
   | `E2E_USERNAME` | `e2e_runner` |
   | `E2E_PASSWORD` | 上面注册时用的密码 |

3. **本地装依赖**：
   ```powershell
   cd tests
   npm install
   npx playwright install chromium
   ```

### 本地跑测试

**只读测试**（推荐，不产生任何副作用）：
```powershell
npx playwright test --grep-invert @write
```

**全量测试**（会真的建草稿、发评论，然后清理）：
```powershell
$env:TEST_USERNAME="e2e_runner"; $env:TEST_PASSWORD="密码"; npx playwright test
```

跑完看 `playwright-report/index.html`（浏览器打开），能看每一步的截图、录像。

### CI 跑测试

每次 push 到 `main` 分支自动跑。看结果：

`https://github.com/A-weixiao/facesworld/actions`

失败时下载 Artifacts 里的 `playwright-report`，看截图和 trace。

---

## 已知限制

### 1. @write 测试会污染 git 历史

每次跑 @write 测试，会往 GitHub 仓库写：
- `drafts/e2e-xxx.html`（建草稿）
- 删掉它
- 提交审核后写 `e2e-xxx.html`（根目录）
- 删掉它

**每次跑完整测试 ≈ 4-8 个 commit**。这些 commit 无害，但会让 git 历史很吵。

**缓解措施**：
- 本地开发时用 `--grep-invert @write`，只跑只读测试
- CI 只在 push 到 main 时跑（配置已经做了）
- `drafts.json` / `pages.json` 的镜像已过滤 e2e-* 数据，不会再产生 "Sync ... from D1" 的噪音 commit

**根本解决**：上 Cloudflare Pages Preview 环境，测试打到独立域名、独立分支。工程量较大，暂未做。

### 2. 论坛限流

`forum.js` 有"30 秒内同一页面最多 3 条"的限流。测试"嵌套回复最多 4 层"会等 31 秒绕开。

跑一轮全量测试约 2-3 分钟，主要慢在这一步。

### 3. change-password 限流

`change-password.js` 有"1 小时 5 次"的限流。反复跑测试会撞 429。

测试断言已放宽到"非 5xx"，撞 429 会跳过细节检查。

**如果你本地连续跑了很多次**，等 1 小时再跑。

### 4. 测试账号密码

**不要**在本地文件里保存密码。测试通过环境变量 `TEST_USERNAME` / `TEST_PASSWORD` 传入。

Windows PowerShell 语法：
```powershell
$env:TEST_USERNAME="e2e_runner"; $env:TEST_PASSWORD="你的密码"; npx playwright test
```

**如果忘记密码**：
1. 用 `e2e_runner` 登录网站 → 设置 → 更改密码
2. 去 GitHub Secrets 更新 `E2E_PASSWORD`
3. 本地跑测试时用新密码

---

## 文件结构

```
tests/
├── .auth/                 # 登录后的 cookie（自动生成，.gitignore 忽略）
├── .gitignore
├── package.json           # Playwright E2E 的依赖与脚本
├── README.md              # 本文件
│
├── unit/                  # 自检脚本：自起 mock，不碰生产
│   ├── unit-fixes.mjs            核心逻辑单测（36 项）
│   ├── admin-403.mjs             管理端点权限（44 项）
│   ├── page-links-migration.mjs  反链迁移（20 项）
│   ├── code-double-spend.mjs     验证码双花（10 项）
│   ├── check-icons.mjs           图标白名单（15 项）
│   ├── check-semantics.mjs       标题层级 + 折叠块（18 项）
│   ├── check-hamburger.mjs       侧栏按钮（11 项）
│   ├── check-settings-template.mjs  设置面板结构（26 项）
│   ├── check-style-plugin.mjs    样式插件 + Toast（26 项）
│   └── check-review-split.mjs    审核工作台拆分对照（38 项）
│
└── e2e/                   # Playwright：打真实站点
    ├── playwright.config.js
    ├── auth.setup.js             # 登录一次，存 storageState
    ├── helpers.js                # login / logout / apiPost 等封装
    ├── api-security.spec.js
    ├── base.spec.js
    ├── draft.spec.js
    └── forum.spec.js
```

### 两类的区别

| | `unit/` | `e2e/` |
|---|---|---|
| 跑法 | `npm test`（仓库根） | `cd tests && npm test` |
| 依赖 | 无（自带 mock 后端） | 需要 Playwright + 真实站点 |
| 碰生产 | 否 | 是（`@write` 标记的会写数据） |
| 速度 | 全部约 40 秒 | 2–3 分钟 |

`unit/` 下的脚本都从 `__dirname` 出发定位仓库根（`path.resolve(__dirname, '..', '..')`），
不写死绝对路径——换机器、换目录都能跑。

## 测试清单

| 测试 | 类型 | 覆盖 |
|------|------|------|
| 基础访问 ×3 | 只读 | 首页 / 月光板式 / 404 |
| 注册接口 ×3 | 只读 | 校验失败分支不创建用户 |
| 登录/登出 ×1 | 只读 | 正确密码能登录，错误密码不能 |
| 改密码接口 ×1 | 只读 | 旧密码错误 → 401 而不是 500 |
| 讨论按钮 ×2 | 只读 | URL 格式是 `?path=` |
| 页面工具卡片 ×1 | 只读 | 正式页面显示评分按钮 |
| @write 论坛互动 ×3 | 写 | @ 提及渲染、嵌套 4 层上限、级联删除 |
| @write 沙盒站 ×1 | 写 | 建草稿 → 提交审核 → 清理 |
| @write 草稿页 UI ×1 | 写 | 草稿页无评分按钮、评分接口拒绝 |

## 添加新测试

1. 在 `smoke.spec.js` 加 `test()` 或 `test.describe()`
2. 只读的不用加标记，会写的加 `{ tag: '@write' }`
3. **必须**在 `finally` 块清理你创建的数据（用 `cleanupPost` / `cleanupDelete`）

示例：

```js
test('我的新测试', { tag: '@write' }, async ({ page }) => {
  const suffix = uniqueSuffix();
  let createdId = null;

  try {
    const r = await apiPost(page, '/api/xxx', { /* ... */ });
    createdId = r.data.id;
    // 断言
  } finally {
    if (createdId) {
      await cleanupDelete(page, '/api/xxx', { id: createdId });
    }
  }
});
```

## 调试

**跑单条测试**：
```powershell
npx playwright test --grep "沙盒站"
```

**开 headed 模式**（看浏览器界面）：
```powershell
npx playwright test --headed
```

**单步调试**：
```powershell
npx playwright test --debug
```

**看上一次失败的 trace**：
```powershell
npx playwright show-trace test-results/xxx/trace.zip
```

## 常见问题

**Q：npm 报"禁止运行脚本"？**
A：用 `npx.cmd` 而不是 `npx`。或改 PowerShell 执行策略：管理员 PowerShell 跑 `Set-ExecutionPolicy RemoteSigned -Scope CurrentUser`。

**Q：storageState 路径报 ENOENT？**
A：`playwright.config.js` 里的 `storageState: '.auth/user.json'` 是**相对 config 文件目录**的，不要写成 `tests/.auth/...`。

**Q：API 请求全部 401？**
A：确认 `helpers.js` 里用的是 `page.context().request`，**不是** `page.request`。前者共享 browser 的 cookie jar，后者不共享。

**Q：`登录/登出` 测试跑完后续全 401？**
A：那条测试要加 `test.use({ storageState: { cookies: [], origins: [] } })`，跑在独立 context 里。否则它的 `logout()` 会销毁共享 session。