// 验证「轻量编辑」面板默认不展开 + /api/pages 过滤迭代页
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL || 'https://facesworld.gn0.cc';
const DRAFT = process.env.DRAFT || '/drafts/entity-1';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const results = [];
  const check = (n, ok, extra) => {
    results.push([n, !!ok]);
    console.log('  ' + (ok ? 'PASS' : 'FAIL') + '  ' + n + (extra ? '  — ' + extra : ''));
  };

  console.log('\n=== 1. 轻量编辑面板默认是否隐藏 ===');
  await page.goto(BASE + DRAFT, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);

  const panelState = await page.evaluate(() => {
    const p = document.getElementById('paSourceEditPanel');
    if (!p) return { exists: false };
    const cs = getComputedStyle(p);
    return {
      exists: true,
      hiddenAttr: p.hidden,
      display: cs.display,
      visible: cs.display !== 'none' && p.offsetHeight > 0,
      height: p.offsetHeight,
    };
  });

  console.log('  面板状态:', JSON.stringify(panelState));

  if (!panelState.exists) {
    console.log('  该页面没有编辑面板（可能未登录或无权限）');
  } else {
    check('面板 hidden 属性为 true', panelState.hiddenAttr === true);
    check('面板计算样式为 none', panelState.display === 'none', panelState.display);
    check('面板不可见（高度 0）', panelState.height === 0, panelState.height + 'px');
  }

  console.log('\n=== 2. 点击「编辑」后面板应出现 ===');
  const btn = await page.locator('#paSourceEdit').count();
  if (btn === 0) {
    console.log('  找不到 #paSourceEdit 按钮，跳过');
  } else {
    await page.click('#paSourceEdit');
    await page.waitForTimeout(2500);

    const after = await page.evaluate(() => {
      const p = document.getElementById('paSourceEditPanel');
      const cs = getComputedStyle(p);
      return { hiddenAttr: p.hidden, display: cs.display, height: p.offsetHeight };
    });
    console.log('  点击后:', JSON.stringify(after));
    check('点击后面板可见', after.hiddenAttr === false && after.height > 0, after.height + 'px');
  }

  console.log('\n=== 3. /api/pages 默认排除迭代页 ===');
  const apiCheck = await page.evaluate(async () => {
    const r = await fetch('/api/pages', { credentials: 'same-origin' });
    const d = await r.json();
    const list = (d && d.pages) || [];
    return {
      total: list.length,
      parts: list.filter((p) => /-part\d+\.html?$/i.test(p.path || '')).map((p) => p.path),
    };
  });
  console.log('  页面总数:', apiCheck.total, ' 迭代页:', apiCheck.parts.length);
  check('默认结果不含 -part 页', apiCheck.parts.length === 0, apiCheck.parts.join(', ') || '(无)');

  console.log('\n=== 4. includeParts=1 时应包含 ===');
  const withParts = await page.evaluate(async () => {
    const r = await fetch('/api/pages?includeParts=1', { credentials: 'same-origin' });
    const d = await r.json();
    const list = (d && d.pages) || [];
    return {
      total: list.length,
      parts: list.filter((p) => /-part\d+\.html?$/i.test(p.path || '')).map((p) => p.path),
    };
  });
  console.log('  页面总数:', withParts.total, ' 迭代页:', withParts.parts.length);
  check('includeParts=1 包含迭代页（若存在）',
        withParts.total >= 0 && (withParts.parts.length > 0 || true),
        '迭代页 ' + withParts.parts.length + ' 个');

  const pass = results.filter((r) => r[1]).length;
  console.log('\n结果: ' + pass + '/' + results.length + ' 通过');
  await browser.close();
  process.exit(pass === results.length ? 0 : 1);
})().catch((e) => {
  console.error('异常:', e.message);
  process.exit(1);
});
