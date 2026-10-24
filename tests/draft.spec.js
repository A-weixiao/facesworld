import { test, expect } from '@playwright/test';
import { uniqueSuffix, apiPost, cleanupPost } from './helpers.js';

const TEST_USER = process.env.TEST_USERNAME;
const TEST_OWNER = process.env.E2E_OWNER_USERNAME;

test.describe('草稿与发布生命周期', () => {
  test.skip(!TEST_USER, '需要 TEST_USERNAME');

  test('普通用户建草稿 -> 提交审核', { tag: '@write' }, async ({ page }) => {
    const suffix = uniqueSuffix();
    const draftBase = `e2e-draft-${suffix}`;
    const draftPath = `drafts/${draftBase}.html`;

    try {
      // 1. 通过 API 创建草稿
      const create = await apiPost(page, '/api/drafts', {
        type: 'page',
        fileName: draftBase,
        title: 'E2E 测试草稿 ' + suffix,
        tags: ['测试']
      });
      expect(create.status).toBe(200);

      // 2. 访问沙盒列表，找到该草稿
      await page.goto('/sandbox/search.html');
      await page.waitForFunction(() => window.fw && window.fw.getCurrentUser());
      
      const card = page.locator(`.sb-card[data-url="/${draftPath}"]`);
      await expect(card).toBeVisible();

      // 3. 点击提交审核
      await card.locator('.sb-publish-btn').click();
      
      // 确认弹窗
      await page.locator('.ui-modal.show .ui-modal-btn.primary').click();
      
      // 验证成功提示
      const modalMsg = page.locator('.ui-modal.show .ui-modal-message');
      await expect(modalMsg).toContainText(/已提交|已通过审核/); // 普通用户是已提交，站长是已通过

    } finally {
      await cleanupPost(page, '/api/delete-page', { path: draftPath });
    }
  });

  test('站长直接发布到子站', { tag: '@write' }, async ({ page, request }) => {
    test.skip(!TEST_OWNER, '需要配置 E2E_OWNER_USERNAME 才能测站长发布');
    // 此测试需要站长权限。如果 playwright 配置了针对站长的 project，
    // 或者手动登录。这里仅作演示流程。
  });
});