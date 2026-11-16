// 在真实页面上验证：原创图片是否显示完整站内链接。
// 用 Data URL 注入一个模拟的 license 响应，绕过需要真实原创图片的限制。
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL || 'https://facesworld.gn0.cc';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const results = [];
  const check = (n, ok, extra) => {
    results.push([n, !!ok]);
    console.log('  ' + (ok ? 'PASS' : 'FAIL') + '  ' + n + (extra ? '  — ' + extra : ''));
  };

  // 拦截元数据接口，返回一条 license=原创 的假数据
  await page.route('**/api/local--files/meta*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        items: [
          {
            name: '测试原图.png',
            author: 'A_weixiao',
            license: '原创',
            source: '',
            note: '',
          },
        ],
      }),
    });
  });

  console.log('\n=== 原创图片渲染（模拟数据）===');
  // 图片授权逻辑在 DOMContentLoaded 时扫描 .region-content 里的 img，
  // 所以要在页面脚本执行前就把图片塞进去。用 addInitScript 在解析
  // 阶段挂一个 MutationObserver，节点一出现就插入测试图片。
  await page.addInitScript(() => {
    const tryInsert = () => {
      const area = document.querySelector('.region-content');
      if (!area || area.querySelector('img[data-test]')) return false;
      const img = document.createElement('img');
      img.setAttribute('data-test', '1');
      img.src = '/local--files/测试原图.png';
      img.alt = 'test';
      area.appendChild(img);
      return true;
    };
    // 尽早轮询，覆盖脚本执行前的时间窗
    let n = 0;
    const timer = setInterval(() => {
      if (tryInsert() || ++n > 200) clearInterval(timer);
    }, 5);
  });

  await page.goto(BASE + '/regions', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.fw, null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  const rendered = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('.license-item')).filter((i) =>
      i.textContent.includes('测试原图'),
    );
    if (!items.length) return null;
    const el = items[0];
    const links = Array.from(el.querySelectorAll('a')).map((a) => ({
      href: a.getAttribute('href'),
      text: a.textContent,
      cls: a.className,
      color: getComputedStyle(a).color,
    }));
    return { text: el.textContent.replace(/\s+/g, ' '), links };
  });

  if (!rendered) {
    console.log('  未渲染出授权条目（页面可能没有 .region-content 或 fw-license-root）');
    check('渲染出授权条目', false);
  } else {
    console.log('  条目文本: ' + rendered.text.slice(0, 200));
    console.log('  链接数量: ' + rendered.links.length);
    rendered.links.forEach((l) => console.log('    ' + l.text + '  class=' + l.cls));

    const hasStation = rendered.text.includes('站内链接');
    check('含「站内链接」行', hasStation);

    const stationLink = rendered.links.find((l) => /local--files/.test(l.href || ''));
    check('站内链接指向 /local--files/', !!stationLink, stationLink ? stationLink.href : '无');

    const isAbsolute = stationLink && /^https?:\/\//.test(stationLink.href);
    check('站内链接是完整 URL', isAbsolute, stationLink ? stationLink.href : '');

    const hasOriginal = rendered.text.includes('本站原创');
    check('来源链接仍显示「本站原创」', hasOriginal);

    // 链接颜色不是默认蓝
    const anyLink = rendered.links[0];
    if (anyLink) {
      const m = anyLink.color.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
      const isBlue = m && +m[1] < 30 && +m[2] < 30 && +m[3] > 200;
      check('链接非默认蓝', !isBlue, anyLink.color);
    }
  }

  const pass = results.filter((r) => r[1]).length;
  console.log('\n结果: ' + pass + '/' + results.length + ' 通过');
  await browser.close();
  process.exit(pass === results.length ? 0 : 1);
})().catch((e) => {
  console.error('异常:', e.message);
  process.exit(1);
});
