// 全局 setup：只登录一次，把 Cookie 存到文件
// 其他测试从文件恢复，不再重新登录
import { test as setup, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const authFile = path.join(__dirname, '.auth', 'user.json');

const TEST_USER = process.env.TEST_USERNAME;
const TEST_PASS = process.env.TEST_PASSWORD;

setup('登录测试账号并保存状态', async ({ page }) => {
  if (!TEST_USER || !TEST_PASS) {
    // 没配账号 → 写一个空文件占位，main 测试会跳过登录相关部分
    fs.mkdirSync(path.dirname(authFile), { recursive: true });
    fs.writeFileSync(authFile, JSON.stringify({ cookies: [], origins: [] }));
    setup.skip(true, '未配置 TEST_USERNAME / TEST_PASSWORD');
    return;
  }

  await page.goto('/');
  await page.waitForFunction(
    () => window.fw && typeof window.fw.getCurrentUser === 'function',
    null,
    { timeout: 15_000 }
  );

  // 如果已经登录（不太可能，但保险）→ 先登出
  if (await page.locator('.acc-user').count() > 0) {
    await page.evaluate(async () => {
      await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
    });
    await page.goto('/');
  }

  await page.locator('#accLogin').click();
  await page.locator('#authModal').waitFor({ state: 'visible' });
  await page.locator('#authUsername').fill(TEST_USER);
  await page.locator('#authPassword').fill(TEST_PASS);
  await page.locator('#authSubmit').click();

  await page.waitForFunction(
    () => {
      const err = document.getElementById('authError');
      const acc = document.querySelector('.acc-user');
      return (err && err.textContent.trim()) || acc;
    },
    null,
    { timeout: 15_000 }
  );

  const errText = (await page.locator('#authError').textContent()) || '';
  if (errText.trim()) {
    throw new Error('setup 登录失败：' + errText.trim());
  }

  // 存 storage state（含 HTTP-only Cookie）
  fs.mkdirSync(path.dirname(authFile), { recursive: true });
  await page.context().storageState({ path: authFile });

  // 验证：用 context.request 检查 storageState 里真的有有效 session
  const me = await page.context().request.get('/api/bootstrap');
  const meData = await me.json();
  if (!meData || !meData.user || meData.user.username !== TEST_USER) {
    throw new Error('setup 后验证失败：storageState 里没有有效 session');
  }
});