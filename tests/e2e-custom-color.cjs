// 真实浏览器验证：自定义颜色主题的保存与恢复。
// 从 tests/ 目录运行：node e2e-custom-color.cjs
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL || 'https://facesworld.gn0.cc';
const USER_ID = process.env.USER_ID || '1';

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();

  const logs = [];
  page.on('console', (m) => logs.push('[' + m.type() + '] ' + m.text()));
  page.on('pageerror', (e) => logs.push('[pageerror] ' + e.message));

  const results = [];
  const check = (name, ok, extra) => {
    results.push([name, !!ok]);
    console.log('  ' + (ok ? 'PASS' : 'FAIL') + '  ' + name + (extra ? '  — ' + extra : ''));
  };

  console.log('\n目标: ' + BASE + '/users/' + USER_ID + '\n');

  await page.goto(BASE + '/users/' + USER_ID, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.fw && window.fw.customColor, null, { timeout: 15000 });

  const styleBefore = await page.evaluate(
    () => !!document.getElementById('fw-custom-color-style'),
  );
  const lsBefore = await page.evaluate(() => localStorage.getItem('fw-custom-accent'));
  check('初始无自定义样式', !styleBefore);
  check('初始 localStorage 为空', lsBefore === null, lsBefore || '');

  const toggle = page.locator('#usCustomColorToggle');
  const panel = page.locator('#usCustomColorPanel');
  const hasUI = (await toggle.count()) > 0;
  check('偏好设置里的开关存在', hasUI);

  if (hasUI) {
    check('面板默认收起', await panel.isHidden());

    await toggle.check();
    await page.waitForTimeout(400);

    const styleAfterCheck = await page.evaluate(
      () => !!document.getElementById('fw-custom-color-style'),
    );
    check('勾选后注入样式', styleAfterCheck);

    const lsAfter = await page.evaluate(() => localStorage.getItem('fw-custom-accent'));
    let rec = null;
    try {
      rec = JSON.parse(lsAfter);
    } catch (e) {}
    check('localStorage 已写入', !!rec, lsAfter || '(空)');
    check('记录 enabled=true', rec && rec.enabled === true);
    check('记录含 hex', rec && !!rec.hex, rec && rec.hex);

    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.fw && window.fw.customColor, null, { timeout: 15000 });
    await page.waitForTimeout(500);

    const styleAfterReload = await page.evaluate(
      () => !!document.getElementById('fw-custom-color-style'),
    );
    check('刷新后仍生效', styleAfterReload);

    const toggleState = await page.evaluate(() => {
      const t = document.getElementById('usCustomColorToggle');
      return t ? t.checked : null;
    });
    check('刷新后开关仍勾选', toggleState === true, String(toggleState));

    const panelHidden = await page.evaluate(() => {
      const p = document.getElementById('usCustomColorPanel');
      return p ? p.hidden : null;
    });
    check('刷新后面板保持收起', panelHidden === true, String(panelHidden));

    await page.evaluate(() => {
      const t = document.getElementById('usCustomColorToggle');
      t.checked = false;
      t.dispatchEvent(new Event('change'));
    });
    await page.waitForTimeout(400);
    const styleAfterOff = await page.evaluate(
      () => !!document.getElementById('fw-custom-color-style'),
    );
    check('取消勾选后样式移除', !styleAfterOff);

    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.fw && window.fw.customColor, null, { timeout: 15000 });
    await page.waitForTimeout(500);
    const styleOffReload = await page.evaluate(
      () => !!document.getElementById('fw-custom-color-style'),
    );
    check('取消后刷新不再生效', !styleOffReload);
  }

  await page.goto(BASE + '/regions', { waitUntil: 'networkidle' });
  const elsewhere = await page.evaluate(() => !!(window.fw && window.fw.customColor));
  check('其它页面已加载 custom-color', elsewhere);

  console.log('\n--- 浏览器控制台（前 20 条）---');
  logs.slice(0, 20).forEach((l) => console.log('  ' + l));
  if (logs.length === 0) console.log('  (无输出)');

  const pass = results.filter((r) => r[1]).length;
  console.log('\n结果: ' + pass + '/' + results.length + ' 通过');

  await browser.close();
  process.exit(pass === results.length ? 0 : 1);
})().catch((e) => {
  console.error('测试异常:', e.message);
  process.exit(1);
});
