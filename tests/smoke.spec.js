// 冒烟测试：覆盖关键链路与最近修复的 bug
//
// 标记：
//   @write  会真的写入生产数据（创建草稿 / 发评论）。CI 上跑，本地需谨慎。
//   无标记  只读测试，随时可跑。
//
// 运行：
//   npx playwright test                        全部
//   npx playwright test --grep-invert @write   只读
//
// 登录：由 tests/auth.setup.js 在测试开始前跑一次，把 Cookie 存到
//       tests/.auth/user.json，所有 spec 从这里恢复登录状态。
//       @write 测试**不再**各自登录 —— 否则会撞 login.js 的
//       "60 秒 3 次"按用户限流。
//
import { test, expect } from '@playwright/test';
import {
  login, logout, waitModal, closeModal,
  uniqueSuffix, waitForFw,
  apiPost, apiDelete, cleanupPost, cleanupDelete,
} from './helpers.js';

const TEST_USER  = process.env.TEST_USERNAME;
const TEST_PASS  = process.env.TEST_PASSWORD;
const hasUser = !!(TEST_USER && TEST_PASS);


// ============================================================
// 基础访问（无需账号）
// ============================================================
test.describe('基础访问', () => {
  test('首页能加载', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.site-header h1')).toBeVisible();
    await expect(page.locator('.page-container')).toBeVisible();
  });

  test('月光板式页面能加载', async ({ page }) => {
    await page.goto('/theme-moonlight.html');
    await expect(page.locator('.site-header')).toBeVisible();
    await expect(page.locator('.page-container')).toBeVisible();
  });

  test('不存在的路径返回 404', async ({ page }) => {
    const resp = await page.goto('/this-does-not-exist-' + Date.now() + '.html');
    expect(resp.status()).toBe(404);
  });
});


// ============================================================
// 注册接口校验失败分支
// 覆盖修复：register.js 的 pErr
//
// ⚠️ 这些测试**绝不创建用户** —— register.js 的执行顺序是
//    ① 校验用户名 → ② 校验密码 → ③ 缺 token → ④ Turnstile → ⑤ INSERT
//    以下测试分别在 ①②③ 提前返回，永远走不到 ⑤。
// ============================================================
test.describe('注册接口', () => {
  function neverSucceed(status) {
    expect(status).not.toBe(200);
    expect(status).not.toBe(201);
    expect([400, 429]).toContain(status);
  }

  test('用户名太短 → 400，不创建用户', async ({ request }) => {
    const resp = await request.post('/api/register', {
      data: { username: 'ab', password: '123456789' }
    });
    neverSucceed(resp.status());
    if (resp.status() === 400) {
      const body = await resp.json();
      expect(body.error).toBeTruthy();
      expect(body.error).not.toMatch(/ReferenceError|undefined is not/);
    }
  });

  test('密码 = 用户名 → 400（覆盖 pErr），不创建用户', async ({ request }) => {
    const uname = 'e2e_pwtest_' + Date.now().toString(36);
    const resp = await request.post('/api/register', {
      data: { username: uname, password: uname }
    });
    neverSucceed(resp.status());
    if (resp.status() === 400) {
      const body = await resp.json();
      // 修复前：pErr 未定义 → 500（被 neverSucceed 抓住）
      // 修复后：validatePassword 返回"密码不能和用户名相同" → 400
      expect(body.error).toMatch(/密码/);
    }
  });

  test('缺 Turnstile → 400，不创建用户', async ({ request }) => {
    const resp = await request.post('/api/register', {
      data: {
        username: 'e2e_test_' + Date.now().toString(36),
        password: 'a-valid-password-123'
      }
    });
    neverSucceed(resp.status());
    if (resp.status() === 400) {
      const body = await resp.json();
      expect(body.error).toMatch(/人机验证/);
    }
  });
});


// ============================================================
// 登录 / 登出
// 覆盖修复：change-password.js 的 pErr
//
// 注意：这条测试会真的调用 logout → 清掉当前 context 的 Cookie。
// 但因为每个测试都从 storageState 重新恢复，不会影响其他测试。
// ============================================================
test.describe('登录/登出', () => {
  test.skip(!hasUser, '需要 TEST_USERNAME / TEST_PASSWORD');

  // 这条测试**不恢复 storageState**：从零开始，自己登录、登出。
  // 如果不加这行，它的 /api/logout 会删掉 setup 存的 session，
  // 导致后面所有依赖 cookie 的测试全部 401。
  test.use({ storageState: { cookies: [], origins: [] } });

  test('正确密码能登录，错误密码不能', async ({ page }) => {
    await page.goto('/');
    await waitForFw(page);

    await login(page, TEST_USER, TEST_PASS);
    await expect(page.locator('.acc-user')).toBeVisible();
    const shown = (await page.locator('.acc-name').textContent()).trim();
    expect(shown).toBe(TEST_USER);
    await logout(page);

    // 错误密码
    await page.locator('#accLogin').click();
    await page.locator('#authModal').waitFor({ state: 'visible' });
    await page.locator('#authUsername').fill(TEST_USER);
    await page.locator('#authPassword').fill('definitely-wrong-' + Date.now());
    await page.locator('#authSubmit').click();

    await page.waitForFunction(
      () => {
        const e = document.getElementById('authError');
        return e && e.textContent.trim().length > 0;
      },
      null,
      { timeout: 15_000 }
    );

    const err = (await page.locator('#authError').textContent()).trim();
    expect(err).toMatch(/用户名或密码错误/);

    await page.locator('#authCancel').click();
  });
});


// ============================================================
// 改密码接口
// 覆盖修复：change-password.js 的 pErr
// ============================================================
test.describe('改密码接口', () => {
  test.skip(!hasUser, '需要 TEST_USERNAME / TEST_PASSWORD');

  test('旧密码错误应返回 4xx，不是 500', async ({ page }) => {
    // storageState 已带登录态，直接用
    const r = await apiPost(page, '/api/change-password', {
      oldPassword: 'definitely-wrong-password-' + Date.now(),
      newPassword: 'new-password-123'
    });

    // 这条测试的核心是验证 change-password.js 的 pErr 修复：
    //   修复前：pErr 未定义 → ReferenceError → 500
    //   修复后：走正常校验分支 → 4xx
    //
    // 但接口有"1 小时 5 次"限流，测试跑多轮会撞 429。
    // 因此断言放宽到"非 5xx"：
    //   401 = 走到密码校验，返回"当前密码错误"  ← 最理想
    //   429 = 撞限流                          ← 环境问题，可接受
    //   400 = 参数校验失败                    ← 不该发生，但也不是 500
    expect(r.status).not.toBe(500);
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);

    if (r.status === 401) {
      expect(r.data.error).toMatch(/当前密码错误/);
    } else if (r.status === 429) {
      console.log('[test] 撞了 change-password 限流（1 小时 5 次），跳过细节断言');
    }
  });
});


// ============================================================
// 讨论按钮 URL 格式
// 覆盖修复：page-actions.js 里 /forum#path= → /forum.html?path=
// ============================================================
test.describe('讨论按钮 URL 格式', () => {
  test('从页面点讨论 → 跳到 ?path= 形式', async ({ page }) => {
    await page.goto('/regions.html');
    await waitForFw(page);

    const discussLink = page.locator('.page-action-card', { hasText: '讨论' });
    await discussLink.waitFor({ state: 'visible', timeout: 15_000 });

    const href = await discussLink.getAttribute('href');
    expect(href).toMatch(/^\/forum\.html\?path=/);
    // 不允许旧的 #path= 形式
    expect(href).not.toMatch(/[^.]forum#/);
  });

  test('直接访问 ?path= 能加载评论区', async ({ page }) => {
    await page.goto('/forum.html?path=' + encodeURIComponent('/regions.html'));
    // 评论区加载完毕 → #forumCount 不再是"正在加载…"
    await page.waitForFunction(
      () => {
        const el = document.getElementById('forumCount');
        return el && el.textContent && el.textContent.indexOf('加载') === -1;
      },
      null,
      { timeout: 15_000 }
    );
    await expect(page.locator('#forumList')).toBeVisible();
  });
});


// ============================================================
// 页面工具卡片
// 覆盖修复：草稿页不显示评分按钮
// ============================================================
test.describe('页面工具卡片', () => {
  test('正式页面显示评分按钮', async ({ page }) => {
    await page.goto('/regions.html');
    await waitForFw(page);
    await page.locator('.page-action-cards').waitFor({ state: 'visible', timeout: 15_000 });
    await expect(page.locator('#paRate')).toBeVisible();
  });
});


// ============================================================
// @write 论坛互动
// 覆盖修复：@ 提及、评论嵌套 4 层上限、级联删除
//
// 登录由 setup 阶段提供（storageState），这里不再各自 login。
// ============================================================
test.describe('@write 论坛互动', () => {
  test.skip(!hasUser, '需要 TEST_USERNAME / TEST_PASSWORD');

  test('发评论 → @ 提及渲染为链接 → 删除', { tag: '@write' }, async ({ page }) => {
    const suffix = uniqueSuffix();
    const mentionTarget = 'e2e_mentioned_' + suffix.slice(0, 4);
    const content = 'e2e 冒烟测试 @' + mentionTarget + ' 内容 ' + suffix;

    let commentId = null;

    try {
      // 用 API 发（比 UI 快，且 UI 已经有其他测试覆盖）
      const r = await apiPost(page, '/api/forum', {
        path: '/regions.html',
        content: content
      });
      expect(r.status).toBe(200);
      expect(r.data.success).toBe(true);
      commentId = r.data.comment.id;

      // 打开论坛，找到这条评论
      await page.goto('/forum.html?path=' + encodeURIComponent('/regions.html'));
      const commentEl = page.locator('.forum-item[data-id="' + commentId + '"]');
      await commentEl.waitFor({ state: 'visible', timeout: 15_000 });

      // 检查 @提及 被渲染成链接
      const mentionLink = commentEl.locator('a[href*="/users/"]', {
        hasText: '@' + mentionTarget
      });
      await expect(mentionLink).toBeVisible();
      const href = await mentionLink.getAttribute('href');
      expect(href).toBe('/users/' + encodeURIComponent(mentionTarget));
    } finally {
      if (commentId) {
        await cleanupDelete(page, '/api/forum', {
          path: '/regions.html',
          id: commentId
        });
      }
    }
  });

  test('嵌套回复最多 4 层', { tag: '@write' }, async ({ page }) => {
    const suffix = uniqueSuffix();
    const createdIds = [];

    try {
      // 第 0 层（顶级）
      let r = await apiPost(page, '/api/forum', {
        path: '/regions.html',
        content: 'e2e 嵌套 L0 ' + suffix
      });
      expect(r.status).toBe(200);
      const topId = r.data.comment.id;
      createdIds.push(topId);

      // 第 1~2 层应成功（此刻限流窗口内共 3 条：L0+L1+L2）
      let parent = topId;
      for (let depth = 1; depth <= 2; depth++) {
        r = await apiPost(page, '/api/forum', {
          path: '/regions.html',
          content: 'e2e 嵌套 L' + depth + ' ' + suffix,
          parentId: parent
        });
        expect(r.status, '第 ' + depth + ' 层应成功').toBe(200);
        parent = r.data.comment.id;
        createdIds.push(parent);
      }

      // 等 31 秒让"30 秒 3 条"限流窗口滚过前 3 条
      console.log('[test] 等待 31 秒绕过论坛限流窗口…');
      await new Promise(function(r) { setTimeout(r, 31000); });

      // 第 3~4 层应成功（新窗口，计数从 0 起）
      for (let depth = 3; depth <= 4; depth++) {
        r = await apiPost(page, '/api/forum', {
          path: '/regions.html',
          content: 'e2e 嵌套 L' + depth + ' ' + suffix,
          parentId: parent
        });
        expect(r.status, '第 ' + depth + ' 层应成功').toBe(200);
        parent = r.data.comment.id;
        createdIds.push(parent);
      }

      // 第 5 层应被拒
      r = await apiPost(page, '/api/forum', {
        path: '/regions.html',
        content: 'e2e 嵌套 L5 ' + suffix,
        parentId: parent
      });
      expect(r.status, '第 5 层应被拒绝').toBe(400);
      expect(r.data.error).toMatch(/层数/);
    } finally {
      // 删顶级即可级联删所有子评论
      if (createdIds.length > 0) {
        await cleanupDelete(page, '/api/forum', {
          path: '/regions.html',
          id: createdIds[0]
        });
      }
    }
  });

  test('级联删除：删父评论后整棵子树消失', { tag: '@write' }, async ({ page }) => {
    const suffix = uniqueSuffix();
    let topId = null;
    const childIds = [];

    try {
      // 建 3 层：top → child → grandchild
      let r = await apiPost(page, '/api/forum', {
        path: '/regions.html',
        content: 'e2e 级联 L0 ' + suffix
      });
      topId = r.data.comment.id;

      r = await apiPost(page, '/api/forum', {
        path: '/regions.html',
        content: 'e2e 级联 L1 ' + suffix,
        parentId: topId
      });
      childIds.push(r.data.comment.id);

      r = await apiPost(page, '/api/forum', {
        path: '/regions.html',
        content: 'e2e 级联 L2 ' + suffix,
        parentId: childIds[0]
      });
      childIds.push(r.data.comment.id);

      // 打开页面确认三条都在
      await page.goto('/forum.html?path=' + encodeURIComponent('/regions.html'));
      for (const id of [topId, ...childIds]) {
        await expect(
          page.locator('.forum-item[data-id="' + id + '"]')
        ).toBeVisible({ timeout: 15_000 });
      }

      // 删顶级
      const del = await apiDelete(page, '/api/forum', {
        path: '/regions.html',
        id: topId
      });
      expect(del.status).toBe(200);
      topId = null;   // 已删，finally 不用再删

      // 刷新页面，三条都应消失
      await page.reload();
      await page.waitForFunction(
        () => {
          const el = document.getElementById('forumCount');
          return el && el.textContent && el.textContent.indexOf('加载') === -1;
        },
        null,
        { timeout: 15_000 }
      );

      for (const id of childIds) {
        await expect(
          page.locator('.forum-item[data-id="' + id + '"]')
        ).toHaveCount(0);
      }
    } finally {
      if (topId) {
        await cleanupDelete(page, '/api/forum', {
          path: '/regions.html',
          id: topId
        });
      }
    }
  });
});


// ============================================================
// @write 沙盒站草稿流程
// 覆盖修复：sandbox.js 提交监听器、publish-draft 正则收窄
// ============================================================
test.describe('@write 沙盒站草稿流程', () => {
  test.skip(!hasUser, '需要 TEST_USERNAME / TEST_PASSWORD');

  test('建草稿 → 提交审核 → 清理', { tag: '@write' }, async ({ page }) => {
    const suffix = uniqueSuffix();
    const draftBase = 'e2e-smoke-' + suffix;
    const draftPath = 'drafts/' + draftBase + '.html';
    const title = 'E2E 冒烟 ' + suffix;

    try {
      // 建草稿（UI 交互，覆盖 sandbox.js 的提交监听器）
      await page.goto('/sandbox.html');

      // 等登录态就绪（.acc-user 出现 = fw.getCurrentUser() 已返回）
      // 不等的话，点"新建页面"时 sandbox.js 会把 user 当成 null，弹登录框而不是展开表单
      await page.locator('.acc-user').waitFor({ state: 'visible', timeout: 15_000 });

      await page.locator('#sbToggleForm').click();
      // 表单校验要求页面文件名带 .html 后缀
      await page.locator('#sbFileName').fill(draftBase + '.html');
      await page.locator('#sbTitle').fill(title);
      await page.locator('#sbSubmit').click();

      // 等任意反馈出现：主结果 或 字段错误
      // 避免表单校验失败时一直干等（showFileError 只改字段下方，不动 #sbResult）
      await page.waitForFunction(
        () => {
          const r = document.getElementById('sbResult');
          const e = document.getElementById('sbFileNameError');
          const e2 = document.getElementById('sbTitleError');
          return (r && !r.hidden) ||
                 (e && !e.hidden && e.textContent.trim()) ||
                 (e2 && !e2.hidden && e2.textContent.trim());
        },
        null,
        { timeout: 60_000 }
      );

      // 如果字段错误出现，直接报出来（比在主结果上超时清晰）
      const fnErr = await page.locator('#sbFileNameError').textContent().catch(() => '');
      const tErr = await page.locator('#sbTitleError').textContent().catch(() => '');
      if (fnErr && fnErr.trim()) throw new Error('文件名校验失败：' + fnErr.trim());
      if (tErr && tErr.trim()) throw new Error('标题校验失败：' + tErr.trim());

      const resultText = await page.locator('#sbResult').textContent();
      const resultClass = await page.locator('#sbResult').getAttribute('class');
      console.log('[test] 沙盒站创建结果:', resultClass, '|', resultText);

      // 断言成功
      expect(resultClass).toContain('ok');

      // 草稿出现在列表
      await expect(
        page.locator('.sb-card[data-url="/' + draftPath + '"]')
      ).toBeVisible({ timeout: 10_000 });

      // 提交审核（覆盖 publish-draft 板式正则收窄）
      await page.locator('.sb-publish-btn[data-path="' + draftPath + '"]').click();
      // confirm 弹窗
      await page.locator('.ui-modal.show .ui-modal-btn.primary').click();
      // 成功 alert
      const okMsg = await waitModal(page);
      expect(okMsg).toMatch(/已提交/);
      await closeModal(page);

      // 清理：删草稿
      await cleanupPost(page, '/api/delete-page', { path: draftPath });
    } finally {
      // 兜底再删一次（可能已被上面删过，404 无所谓）
      await cleanupPost(page, '/api/delete-page', { path: draftPath });
    }
  });
});


// ============================================================
// @write 草稿页 UI
// 覆盖修复：草稿页不显示评分按钮、草稿页评分接口被拒
// ============================================================
test.describe('@write 草稿页 UI', () => {
  test.skip(!hasUser, '需要 TEST_USERNAME / TEST_PASSWORD');

  test('草稿页不显示评分按钮，评分接口也拒绝草稿路径', { tag: '@write' }, async ({ page }) => {
    const suffix = uniqueSuffix();
    const draftBase = 'e2e-ui-' + suffix;
    const draftPath = 'drafts/' + draftBase + '.html';

    try {
      // 用 API 建草稿（比 UI 快）
      const create = await apiPost(page, '/api/drafts', {
        type: 'page',
        fileName: draftBase,
        title: 'E2E UI ' + suffix,
        tags: []
      });
      expect(create.status).toBe(200);

      // 打开草稿页
      await page.goto('/' + draftPath);
      await waitForFw(page);

      // 等工具卡片渲染
      await page.locator('.page-action-cards').waitFor({ state: 'visible', timeout: 15_000 });

      // 草稿页不应有评分按钮
      await expect(page.locator('#paRate')).toHaveCount(0);

      // 但应有"编辑源代码"按钮
      await expect(page.locator('#paSourceEdit')).toBeVisible();

      // 直接调评分接口 → 应被拒（路径不合法）
      const rate = await apiPost(page, '/api/page-ratings', {
        path: '/' + draftPath,
        rating: 1
      });
      expect(rate.status).toBe(400);
    } finally {
      await cleanupPost(page, '/api/delete-page', { path: draftPath });
    }
  });
});