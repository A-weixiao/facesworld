// 全局 setup：只登录一次，把 Cookie 存到文件
// 其他测试从文件恢复，不再重新登录
import { test as setup } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 登录态放在 tests/.auth/，与 playwright.config.js 里的 storageState 一致。
// 本文件在 tests/e2e/ 下，所以要退一层。
// .auth/ 已被 tests/.gitignore 忽略，不会入库。
const authFile = path.join(__dirname, '..', '.auth', 'user.json');

const TEST_USER = process.env.TEST_USERNAME;
const TEST_PASS = process.env.TEST_PASSWORD;

setup('登录测试账号并保存状态', async ({ page }) => {
  if (!TEST_USER || !TEST_PASS) {
    // 凭据缺失时**直接失败**，不要 skip。
    //
    // 原来的写法是 setup.skip(true, ...) 然后 return —— 配合
    // playwright.config.js 里其它 spec 的 test.skip，CI 在缺 secrets 时
    // 会以「0 失败」通过，而实际执行的断言可能只剩个位数。这种"假绿"
    // 比覆盖率低更危险：它让人以为 CI 在保护代码。
    //
    // 要跑离线测试请用 npm run test:readonly（明确排除需要登录的用例），
    // 而不是让 CI 悄悄跳过。
    throw new Error(
      '缺少 TEST_USERNAME / TEST_PASSWORD 环境变量。\n' +
        '需要登录的测试无法运行。\n' +
        '如果只想跑不需要登录的用例，请用：npm run test:readonly',
    );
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
      await fetch('/api/account/logout', { method: 'POST', credentials: 'same-origin' });
    });
    await page.goto('/');
  }

  await page.locator('#accLogin').click();
  await page.waitForURL(/\/login\.html\?/);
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

  const errText =
    (await page.locator('#authError').count()) > 0
      ? (await page.locator('#authError').textContent()) || ''
      : '';
  if (errText.trim()) {
    throw new Error('setup 登录失败：' + errText.trim());
  }

  // 存 storage state（含 HTTP-only Cookie）
  fs.mkdirSync(path.dirname(authFile), { recursive: true });
  await page.context().storageState({ path: authFile });

  // 验证：用 context.request 检查 storageState 里真的有有效 session
  const me = await page.context().request.get('/api/account/bootstrap');
  const meData = await me.json();
  if (!meData || !meData.user || meData.user.username !== TEST_USER) {
    throw new Error('setup 后验证失败：storageState 里没有有效 session');
  }
});