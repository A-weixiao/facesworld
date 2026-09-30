// 测试常用封装：登录 / 登出 / 弹窗 / 唯一名
import { expect } from '@playwright/test';

// 时间戳 + 随机后缀，避免重复运行的命名冲突
export function uniqueSuffix() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
}

// 等 fw 命名空间就绪
export async function waitForFw(page) {
  await page.waitForFunction(
    () => window.fw && typeof window.fw.getCurrentUser === 'function',
    null,
    { timeout: 10_000 }
  );
}

// 登出：调 API 后回到首页
export async function logout(page) {
  await page.evaluate(async () => {
    await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
  });
  await page.goto('/');
  await waitForFw(page);
}

// 登录：填表 → 等 .acc-user 出现；失败抛异常
export async function login(page, username, password) {
  await page.goto('/');
  await waitForFw(page);

  // 已登录 → 先登出
  if (await page.locator('.acc-user').count() > 0) {
    await logout(page);
  }

  await page.locator('#accLogin').click();
  await page.locator('#authModal').waitFor({ state: 'visible' });
  await page.locator('#authUsername').fill(username);
  await page.locator('#authPassword').fill(password);
  await page.locator('#authSubmit').click();

  // 等出结果：成功 → .acc-user 出现；失败 → #authError 有文字
  await page.waitForFunction(
    () => {
      const err = document.getElementById('authError');
      const acc = document.querySelector('.acc-user');
      return (err && err.textContent.trim()) || acc;
    },
    null,
    { timeout: 10_000 }
  );

  const errText = (await page.locator('#authError').textContent()) || '';
  if (errText.trim()) {
    throw new Error('登录失败：' + errText.trim());
  }
}

// 等 fw.ui.alert / confirm 弹窗出现，返回 message 文字
export async function waitModal(page) {
  const modal = page.locator('.ui-modal.show');
  await modal.waitFor({ state: 'visible', timeout: 10_000 });
  return await modal.locator('.ui-modal-message').innerText();
}

// 点主按钮关闭弹窗
export async function closeModal(page) {
  await page.locator('.ui-modal.show .ui-modal-btn.primary').click();
  await page.locator('.ui-modal.show').waitFor({ state: 'hidden', timeout: 5_000 });
}