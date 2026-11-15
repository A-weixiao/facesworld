// 验证新的取色弹窗：三视图切换、应用/取消/恢复默认、无闪烁。
// 从 tests/ 目录运行：node e2e-custom-color.cjs
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL || 'https://facesworld.gn0.cc';
const USER_ID = process.env.USER_ID || '1';

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();

  const errors = [];
  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));

  const results = [];
  const check = (name, ok, extra) => {
    results.push([name, !!ok]);
    console.log('  ' + (ok ? 'PASS' : 'FAIL') + '  ' + name + (extra ? '  — ' + extra : ''));
  };

  console.log('\n目标: ' + BASE + '/users/' + USER_ID + '\n');

  await page.goto(BASE + '/users/' + USER_ID, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.fw && window.fw.customColor, null, { timeout: 15000 });

  // 1. 早期脚本是否在 head 中
  const earlyInHead = await page.evaluate(() => {
    const s = document.querySelector('head script[src="/js/custom-color-early.js"]');
    return !!s;
  });
  check('custom-color-early.js 在 head 中', earlyInHead);

  // 2. 弹窗默认隐藏
  const modalHidden = await page.evaluate(() => {
    const m = document.getElementById('usCustomColorModal');
    return m ? m.hidden : null;
  });
  check('弹窗默认隐藏', modalHidden === true, String(modalHidden));

  // 3. 「更改」按钮存在，且无启用复选框/实验性标签位置正确
  const hasOpenBtn = await page.locator('#usCustomColorOpen').count();
  check('「更改」按钮存在', hasOpenBtn === 1);
  const noToggle = await page.locator('#usCustomColorToggle').count();
  check('不再有启用复选框', noToggle === 0);

  if (hasOpenBtn === 1) {
    // 4. 点开弹窗
    await page.click('#usCustomColorOpen');
    await page.waitForTimeout(300);
    const opened = await page.evaluate(
      () => !document.getElementById('usCustomColorModal').hidden,
    );
    check('点「更改」后弹窗出现', opened);

    // 5. 三个标签存在，默认圆形
    const tabs = await page.locator('.cc-tab').count();
    check('三个视图标签存在', tabs === 3, String(tabs));
    const activeView = await page.evaluate(() => {
      const el = document.querySelector('.cp-view-wheel');
      return el ? !el.hidden : null;
    });
    check('默认显示圆形色盘', activeView === true);

    // 6. 切到方形
    await page.click('.cc-tab[data-view="square"]');
    await page.waitForTimeout(200);
    const squareShown = await page.evaluate(() => {
      const sq = document.querySelector('.cp-view-square');
      const wh = document.querySelector('.cp-view-wheel');
      return sq && !sq.hidden && wh.hidden;
    });
    check('切到方形色盘', squareShown);
    const hueBar = await page.locator('.cp-hue-bar').count();
    check('方形视图右侧有色相条', hueBar === 1);

    // 7. 切到 RGB，检查数字框宽度够
    await page.click('.cc-tab[data-view="rgb"]');
    await page.waitForTimeout(200);
    const rgbShown = await page.evaluate(() => {
      const r = document.querySelector('.cp-view-rgb');
      return r && !r.hidden;
    });
    check('切到 RGB 视图', rgbShown);

    const numBox = await page.evaluate(() => {
      const el = document.querySelector('.cp-rgb-num');
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { width: el.clientWidth, scrollW: el.scrollWidth, font: cs.fontFamily };
    });
    check(
      'RGB 数字框不裁切（scrollWidth <= clientWidth）',
      numBox && numBox.scrollW <= numBox.clientWidth,
      numBox ? numBox.width + 'px / scroll ' + numBox.scrollW : '',
    );

    // 8. 三个按钮存在
    for (const [id, label] of [
      ['usCcApply', '应用'],
      ['usCcCancel', '取消'],
      ['usCcReset', '恢复默认'],
    ]) {
      const n = await page.locator('#' + id).count();
      check('按钮「' + label + '」存在', n === 1);
    }

    // 9. 点应用 → 写入 localStorage
    await page.click('#usCcApply');
    await page.waitForTimeout(500);
    const saved = await page.evaluate(() => localStorage.getItem('fw-custom-accent'));
    let rec = null;
    try {
      rec = JSON.parse(saved);
    } catch (e) {}
    check('应用后已保存', !!rec && rec.enabled === true, saved || '(空)');

    // 10. 刷新后仍生效
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.fw && window.fw.customColor, null, { timeout: 15000 });
    await page.waitForTimeout(400);
    const stillApplied = await page.evaluate(
      () => !!document.getElementById('fw-custom-color-style'),
    );
    check('刷新后仍生效', stillApplied);

    // 11. 再打开，点恢复默认
    await page.click('#usCustomColorOpen');
    await page.waitForTimeout(200);
    await page.click('#usCcReset');
    await page.waitForTimeout(400);
    const afterReset = await page.evaluate(() => ({
      style: !!document.getElementById('fw-custom-color-style'),
      ls: localStorage.getItem('fw-custom-accent'),
    }));
    check('恢复默认后样式移除', !afterReset.style);
    check('恢复默认后 localStorage 清空', afterReset.ls === null);
  }

  if (errors.length) {
    console.log('\n--- 页面错误 ---');
    errors.slice(0, 10).forEach((e) => console.log('  ' + e));
  }

  const pass = results.filter((r) => r[1]).length;
  console.log('\n结果: ' + pass + '/' + results.length + ' 通过');

  await browser.close();
  process.exit(pass === results.length ? 0 : 1);
})().catch((e) => {
  console.error('测试异常:', e.message);
  process.exit(1);
});
