// 冒烟测试：覆盖注册/登录/改密码/建草稿/提交审核/审核页 关键链路
import { test, expect } from '@playwright/test';
import {
  login, logout, waitModal, closeModal, uniqueSuffix, waitForFw
} from './helpers.js';

const TEST_USER  = process.env.TEST_USERNAME;
const TEST_PASS  = process.env.TEST_PASSWORD;
const ADMIN_USER = process.env.TEST_ADMIN_USERNAME;
const ADMIN_PASS = process.env.TEST_ADMIN_PASSWORD;

const hasUser  = !!(TEST_USER && TEST_PASS);
const hasAdmin = !!(ADMIN_USER && ADMIN_PASS);

// ============================================================
// 基础访问（无需账号）
// ============================================================
test.describe('基础访问', () => {
  test('首页能加载', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.site-header h1')).toBeVisible();
    await expect(page.locator('.page-container')).toBeVisible();
  });

  test('板式页面能加载', async ({ page }) => {
    await page.goto('/theme-moonlight.html');
    await expect(page.locator('.site-header')).toBeVisible();
    await expect(page.locator('.page-container')).toBeVisible();
  });

  test('不存在的路径返回 404', async ({ page }) => {
    const resp = await page.goto('/this-page-does-not-exist-' + Date.now() + '.html');
    expect(resp.status()).toBe(404);
  });
});

// ============================================================
// 注册接口校验失败分支
//
// ⚠️ 这些测试**绝不创建用户**。
//    register.js 的执行顺序：
//      ① content-length → ② 限流 → ③ 解析 body → ④ 蜜罐
//      → ⑤ validateUsername → ⑥ validatePassword
//      → ⑦ 缺 token → ⑧ Turnstile → ⑨ 用户名占用 → ⑩ INSERT
//    以下测试分别在 ⑤ / ⑥ / ⑦ 提前返回，永远走不到 ⑩。
//    因此不会推高 users 表的自增 ID，也不会消耗 Turnstile 配额。
//
// ⚠️ 绝不在此文件里添加"注册成功路径"的测试。
//    那会真的创建用户、污染 UID，并且需要真实 Turnstile token。
//
// 覆盖修复 #1：register.js 的 pErr（通过"密码 = 用户名"触发 ⑥）
// ============================================================
test.describe('注册接口', () => {
  // 兜底断言：一旦未来有人改 register.js 把校验后移，测试立刻失败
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

  test('密码 = 用户名 → 400（覆盖 pErr 修复），不创建用户', async ({ request }) => {
    // 这个请求在 register.js 第 ⑥ 步返回，早于 Turnstile 检查，
    // 不消耗 Turnstile 配额，也不会创建用户。
    const uname = 'e2e_pwtest_' + Date.now().toString(36);
    const resp = await request.post('/api/register', {
      data: { username: uname, password: uname }
    });

    neverSucceed(resp.status());

    if (resp.status() === 400) {
      const body = await resp.json();
      // 修复前：pErr 未定义 → 500（会被 neverSucceed 抓住）
      // 修复后：validatePassword 返回"密码不能和用户名相同" → 400
      expect(body.error).toMatch(/密码/);
    }
  });

  test('合法格式但缺 Turnstile → 400，不创建用户', async ({ request }) => {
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
// ============================================================
test.describe('登录', () => {
  test.skip(!hasUser, '需要 TEST_USERNAME / TEST_PASSWORD');

  test('正确密码能登录，错误密码不能', async ({ page }) => {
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
      { timeout: 10_000 }
    );

    const err = (await page.locator('#authError').textContent()).trim();
    expect(err).toMatch(/用户名或密码错误/);

    await page.locator('#authCancel').click();
  });
});

// ============================================================
// 改密码接口（覆盖修复 #2：change-password.js 的 pErr）
// 只验证接口不会 500，不实际改密码
// ============================================================
test.describe('改密码接口', () => {
  test.skip(!hasUser, '需要 TEST_USERNAME / TEST_PASSWORD');

  test('旧密码错误时应返回 401，而不是 500', async ({ page }) => {
    await login(page, TEST_USER, TEST_PASS);

    const resp = await page.request.post('/api/change-password', {
      data: {
        oldPassword: 'definitely-wrong-password-' + Date.now(),
        newPassword: 'new-password-123'
      }
    });

    // 修复前：pErr 未定义 → 500
    // 修复后：旧密码错误 → 401
    expect(resp.status()).toBe(401);
    const body = await resp.json();
    expect(body.error).toMatch(/当前密码错误/);

    await logout(page);
  });
});

// ============================================================
// 沙盒站草稿流程（覆盖修复 #3 #4 #5 #6）
//   #3 review-info.js 的 draftPath
//   #4 review-decision.js 的 draftPath
//   #5 publish-draft.js 的正则收窄 + 死代码
//   #6 sandbox.js 的提交监听器
// 标 @write，因为它会真的创建 GitHub 文件和 D1 记录
// ============================================================
test.describe('沙盒站草稿流程', () => {
  test.skip(!hasUser, '需要 TEST_USERNAME / TEST_PASSWORD');

  test('建草稿 → 提交审核 → 审核页可见 → 清理', { tag: '@write' }, async ({ page }) => {
    await login(page, TEST_USER, TEST_PASS);

    const suffix = uniqueSuffix();
    const draftBase = 'e2e-smoke-' + suffix;
    const draftPath = 'drafts/' + draftBase + '.html';
    const title = 'E2E 冒烟 ' + suffix;

    // ---- 1. 建草稿（覆盖修复 #6）----
    await page.goto('/sandbox.html');
    await page.locator('#sbToggleForm').click();
    await page.locator('#sbFileName').fill(draftBase);
    await page.locator('#sbTitle').fill(title);
    await page.locator('#sbSubmit').click();

    await page.waitForFunction(
      () => {
        const r = document.getElementById('sbResult');
        return r && !r.hidden && r.classList.contains('ok');
      },
      null,
      { timeout: 20_000 }
    );

    // 草稿出现在列表
    await expect(
      page.locator('.sb-card[data-url="/' + draftPath + '"]')
    ).toBeVisible({ timeout: 5_000 });

    // ---- 2. 提交审核（覆盖修复 #5：普通草稿必须走非板式分支）----
    await page.locator('.sb-publish-btn[data-path="' + draftPath + '"]').click();
    // confirm 弹窗
    await page.locator('.ui-modal.show .ui-modal-btn.primary').click();
    // 成功 alert
    const okMsg = await waitModal(page);
    expect(okMsg).toMatch(/已提交/);
    await closeModal(page);

    // ---- 3. 管理员登录，审核页应可见（覆盖修复 #3）----
    if (hasAdmin) {
      await logout(page);
      await login(page, ADMIN_USER, ADMIN_PASS);

      await page.goto('/review.html');

      // 待审列表里应出现我们刚提交的草稿
      const listItem = page.locator('.rv-list-item:has-text("' + title + '")');
      await listItem.waitFor({ state: 'visible', timeout: 15_000 });

      // 点进详情，验证 review-info 不再 500（覆盖修复 #3）
      await listItem.click();

      // 页面应显示 iframe / header / notice 之一，而不是 rv-error
      await page.waitForFunction(
        () => {
          const el = document.getElementById('rvContent');
          if (!el) return false;
          return el.querySelector(
            '.rv-preview-frame, .rv-image-wrap, .rv-header, .rv-notice'
          );
        },
        null,
        { timeout: 15_000 }
      );

      // 明确检查没有"加载失败"
      const bodyText = await page.locator('#rvContent').innerText();
      expect(bodyText).not.toMatch(/加载失败|无效路径/);

      await logout(page);
    }

    // ---- 4. 清理：用原作者删草稿 ----
    await login(page, TEST_USER, TEST_PASS);

    const delResp = await page.request.post('/api/delete-page', {
      data: { path: draftPath }
    });
    // 200 = 成功删除；404 = 已被清理过，都接受
    expect([200, 404]).toContain(delResp.status());

    await logout(page);
  });
});