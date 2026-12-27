// 测试常用封装：登录 / 登出 / 弹窗 / 唯一名 / API 快捷方法

// 时间戳 + 随机后缀，避免重复运行的命名冲突
export function uniqueSuffix() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
}

// 等 fw 命名空间就绪
export async function waitForFw(page) {
  await page.waitForFunction(
    () => window.fw && typeof window.fw.getCurrentUser === 'function',
    null,
    { timeout: 15_000 }
  );
}

// 登出：调 API 后回到首页
export async function logout(page) {
  await page.evaluate(async () => {
    await fetch('/api/account/logout', { method: 'POST', credentials: 'same-origin' });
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
  await page.waitForURL(/\/login\.html\?/);
  await page.locator('#authModal').waitFor({ state: 'visible' });
  await page.locator('#authUsername').fill(username);
  await page.locator('#authPassword').fill(password);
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
    throw new Error('登录失败：' + errText.trim());
  }
}

// 等 fw.ui.alert / confirm 弹窗出现，返回 message 文字
export async function waitModal(page) {
  const modal = page.locator('.ui-modal.show');
  await modal.waitFor({ state: 'visible', timeout: 15_000 });
  return await modal.locator('.ui-modal-message').innerText();
}

// 点主按钮关闭弹窗
export async function closeModal(page) {
  await page.locator('.ui-modal.show .ui-modal-btn.primary').click();
  await page.locator('.ui-modal.show').waitFor({ state: 'hidden', timeout: 5_000 });
}

// 直接走 API 的封装（自动带 cookie）
//
// ⚠️ 关键：用 page.context().request 而不是 page.request。
//    - page.request       → 独立 API request context，**不共享** browser 的 cookie jar
//    - page.context().request → 绑定在 browser context 上，**共享** cookie jar
//    storageState 恢复的 sid cookie 只在 browser context 里，
//    用 page.request 会带上"未登录"身份 → 401。
export async function apiPost(page, path, body) {
  const r = await page.context().request.post(path, { data: body });
  let data = null;
  try { data = await r.json(); } catch (e) {}
  return { ok: r.ok(), status: r.status(), data };
}

export async function apiDelete(page, path, body) {
  const r = await page.context().request.delete(path, { data: body });
  let data = null;
  try { data = await r.json(); } catch (e) {}
  return { ok: r.ok(), status: r.status(), data };
}

// 静默清理，失败只打日志，不抛异常
export async function cleanupPost(page, path, body) {
  try {
    const r = await page.context().request.post(path, { data: body });
    if (!r.ok() && r.status() !== 404) {
      console.warn('[cleanup] 清理失败', path, r.status());
    }
  } catch (e) {
    console.warn('[cleanup] 清理异常', path, e.message);
  }
}

export async function cleanupDelete(page, path, body) {
  try {
    const r = await page.context().request.delete(path, { data: body });
    if (!r.ok() && r.status() !== 404) {
      console.warn('[cleanup] 清理失败', path, r.status());
    }
  } catch (e) {
    console.warn('[cleanup] 清理异常', path, e.message);
  }
}