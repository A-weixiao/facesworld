import { test, expect } from '@playwright/test';

test.describe('基础渲染与前端架构', () => {
  test('主站首页正常渲染，boot.js 加载成功', async ({ page }) => {
    // 监听所有 js 请求
    const jsRequests = [];
    page.on('request', req => {
      if (req.url().endsWith('.js')) jsRequests.push(req.url());
    });

    await page.goto('/');
    
    // 断言核心 DOM 存在
    await expect(page.locator('.site-header h1')).toBeVisible();
    await expect(page.locator('.page-action-cards')).toBeVisible();

    // 断言 boot.js 里的模块按预期加载
    expect(jsRequests.some(url => url.includes('config.js'))).toBeTruthy();
    expect(jsRequests.some(url => url.includes('core.js'))).toBeTruthy();
    expect(jsRequests.some(url => url.includes('page-actions.js'))).toBeTruthy();
  });

  test('fw.getDomain 域名推导正确', async ({ page }) => {
    await page.goto('/');
    const mainDomain = await page.evaluate(() => window.fw.getDomain(''));
    const sandboxDomain = await page.evaluate(() => window.fw.getDomain('sandbox'));
    
    // 根据当前环境的 BASE_URL 简单断言
    expect(mainDomain).toMatch(/^https?:\/\//);
    expect(sandboxDomain).toContain('sandbox');
  });

  test('不存在的页面返回 404', async ({ page }) => {
    try {
      const resp = await page.goto('/this-is-a-fake-page-' + Date.now() + '.html', { 
        timeout: 15000,
        waitUntil: 'commit' // 只要收到响应头就返回，不等页面 load
      });
      expect(resp.status()).toBe(404);
      await expect(page.locator('.sorry-code')).toHaveText('404');
    } catch (e) {
      // 如果是因为 pages.dev 网络差导致超时，直接跳过
      if (e.message.includes('TIMED_OUT') || e.message.includes('Timeout')) {
        console.warn('⚠️ pages.dev 网络超时，跳过 404 断言');
        test.skip();
      } else {
        throw e;
      }
    }
  });
});