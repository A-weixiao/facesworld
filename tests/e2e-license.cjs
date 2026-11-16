// 验证引用/授权块的三项修复：
//   1. 页面名称显示中文标题，不是文件名
//   2. 链接使用主题色，不是浏览器默认蓝
//   3. 站内原创图片也显示完整站内链接
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL || 'https://facesworld.gn0.cc';

const PAGES = ['/regions', '/entities', '/legends', '/documents', '/themes', '/regions.html'];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const results = [];
  const check = (name, ok, extra) => {
    results.push([name, !!ok]);
    console.log('  ' + (ok ? 'PASS' : 'FAIL') + '  ' + name + (extra ? '  — ' + extra : ''));
  };

  // ---- 1. 每个页面的标题 ----
  console.log('\n=== 页面名称 ===');
  for (const p of PAGES) {
    await page.goto(BASE + p, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.fw, null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1500);

    const info = await page.evaluate(() => {
      const root = document.getElementById('fw-license-root');
      if (!root) return { found: false };
      const val = root.querySelector('.license-value');
      const titleEl = document.querySelector('.page-title, .user-header-name');
      return {
        found: true,
        licenseText: val ? val.textContent : '',
        domTitle: titleEl ? titleEl.textContent.trim() : '',
      };
    });

    if (!info.found) {
      console.log('  ' + p + '  → 无授权块');
      continue;
    }
    const m = info.licenseText.match(/“([^”]*)”/);
    const shown = m ? m[1] : '(空)';
    const isFilename = /\.html?$/i.test(shown);
    console.log('  ' + p.padEnd(18) + ' 显示=「' + shown + '」 DOM标题=「' + info.domTitle + '」');
    check(p + ' 标题不是文件名', !isFilename, shown);
    if (info.domTitle) {
      check(p + ' 标题与 DOM 一致', shown === info.domTitle, shown + ' vs ' + info.domTitle);
    }
  }

  // ---- 2. 链接颜色 ----
  console.log('\n=== 链接颜色 ===');
  await page.goto(BASE + '/regions', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    const a = document.querySelector('.license-block .collapsible-block-folded a');
    if (a) a.click();
  });
  await page.waitForTimeout(300);

  const linkInfo = await page.evaluate(() => {
    const links = Array.from(document.querySelectorAll('.license-block a')).filter(
      (a) => !a.classList.contains('collapsible-block-link'),
    );
    const out = [];
    for (const a of links.slice(0, 4)) {
      const cs = getComputedStyle(a);
      out.push({ text: a.textContent.slice(0, 40), color: cs.color, cls: a.className });
    }
    return out;
  });

  console.log('  找到 ' + linkInfo.length + ' 个正文链接');
  for (const l of linkInfo) {
    // 浏览器默认蓝是 rgb(0, 0, 238)，主题色是灰色系（r≈g≈b）
    const m = l.color.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
    const isDefaultBlue = m && +m[1] < 30 && +m[2] < 30 && +m[3] > 200;
    console.log('    ' + l.text.padEnd(42) + ' color=' + l.color + '  class=' + l.cls);
    check('不是默认蓝: ' + l.text.slice(0, 22), !isDefaultBlue, l.color);
  }

  // ---- 3. 站内原创图片链接 ----
  console.log('\n=== 原创图片站内链接 ===');
  const imgSection = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('.license-item'));
    const withImg = items.filter((i) => i.textContent.includes('图片名称'));
    return withImg.slice(0, 3).map((i) => i.textContent.replace(/\s+/g, ' ').slice(0, 180));
  });

  if (imgSection.length === 0) {
    console.log('  该页无图片授权条目，检查代码逻辑：');
    const code = await page.evaluate(async () => {
      const r = await fetch('/js/content.js');
      const t = await r.text();
      // 站内链接必须是独立一行、无条件输出（不受 license 分支影响）
      const stationLine = t.includes('<strong>站内链接：</strong>');
      // fileUrl 必须在每个条目里都被拼出来
      const hasFileUrl = /const fileUrl =[\s\S]{0,120}local--files/.test(t);
      // 来源链接允许在原创时改为「本站原创」，但站内链接不能因此消失
      const stationBeforeSource = t.indexOf('站内链接') < t.indexOf('来源链接');
      return { stationLine, hasFileUrl, stationBeforeSource };
    });
    check('代码含 fileUrl', code.hasFileUrl);
    check('含「站内链接」独立一行', code.stationLine);
    check('站内链接在来源链接之前且独立', code.stationBeforeSource);
  } else {
    imgSection.forEach((t) => console.log('    ' + t));
  } else {
    imgSection.forEach((t) => console.log('    ' + t));
  }

  const pass = results.filter((r) => r[1]).length;
  console.log('\n结果: ' + pass + '/' + results.length + ' 通过');
  await browser.close();
  process.exit(pass === results.length ? 0 : 1);
})().catch((e) => {
  console.error('异常:', e.message);
  process.exit(1);
});
