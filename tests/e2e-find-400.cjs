// 抓取页面加载时的所有失败请求，定位那个 400。
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL || 'https://facesworld.gn0.cc';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();

  const failed = [];
  page.on('response', (res) => {
    if (res.status() >= 400) {
      failed.push({ status: res.status(), url: res.url(), method: res.request().method() });
    }
  });
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('  [console.error] ' + m.text());
  });

  for (const p of ['/users/1', '/regions', '/']) {
    console.log('\n=== ' + p + ' ===');
    failed.length = 0;
    await page.goto(BASE + p, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    if (failed.length === 0) {
      console.log('  无失败请求');
    } else {
      failed.forEach((f) => console.log('  ' + f.status + '  ' + f.method + '  ' + f.url));
    }
  }

  await browser.close();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
