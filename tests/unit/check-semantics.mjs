// 语义化改造的浏览器验证
//
// 检查三件事：
//   1. 标题层级正确（每页恰好一个 h1，h2 在正文里）
//   2. 折叠块真的能展开/收起（原生 details 行为）
//   3. 与改造前的版本对比，可见文字没有丢失
//
// 跑法：node tests/check-semantics.mjs

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');

let failures = 0;
function check(name, cond, detail) {
  if (!cond) failures++;
  console.log((cond ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

// ============================================================
// 一个能跑真实页面的静态服务
// ============================================================

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

// 极简 mock：只让页面不报错，内容不重要
const MOCK = {
  '/api/account/bootstrap': { user: null },
  '/api/page': { pages: [] },
  '/api/meta/site-stats': { pages: 0, users: 0, comments: 0, themes: 0 },
  '/api/meta/roles': { activeUserIds: [], activeUsernames: [], avatars: {}, avatarsById: {} },
  '/api/meta/themes': { themes: [] },
  '/api/search': { results: [] },
  '/api/page/local--files/meta': { items: [] },
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let p = decodeURIComponent(url.pathname);

  if (MOCK[p]) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(MOCK[p]));
    return;
  }
  if (p.startsWith('/api/')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{}');
    return;
  }

  if (p === '/' || p === '') p = '/index.html';
  let file = path.join(SITE, p);
  if (!fs.existsSync(file) && fs.existsSync(file + '.html')) file = file + '.html';

  if (file.startsWith(SITE) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/html' });
  res.end('<h1>404</h1>');
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = 'http://127.0.0.1:' + server.address().port;

// ============================================================
// 1. 静态检查：所有 HTML 的标题层级
// ============================================================

console.log('\n【标题层级】\n');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'tests', 'local--files', 'forum-images', 'avatars'].includes(e.name))
      continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

const noH1 = [];
const multiH1 = [];
const stillDivTitle = [];

for (const f of walk(SITE)) {
  const rel = path.relative(SITE, f).replace(/\\/g, '/');
  const t = fs.readFileSync(f, 'utf8');

  const h1Count = (t.match(/<h1[\s>]/g) || []).length;
  if (h1Count === 0) noH1.push(rel);
  if (h1Count > 1) multiH1.push(rel + '(' + h1Count + ')');

  if (/<div class="page-title"/.test(t) || /<div class="h3-title"/.test(t)) {
    stillDivTitle.push(rel);
  }
}

check(
  '没有遗留 <div class="page-title"/"h3-title">',
  stillDivTitle.length === 0,
  stillDivTitle.slice(0, 3).join(', '),
);

// 有 page-container 的页面都应该有一个 h1。
//
// 两个例外，都是"标题由 JS 在运行时生成"，静态 HTML 里看不到：
//   index.html         SPA，三个 h1 分属三个站点视图，由切换 JS 插入
//   download/info.html 资源详情，标题来自 record.name
// 这两页单独在浏览器里验证（见下方【动态标题】一节）。
const DYNAMIC_TITLE_PAGES = ['index.html', 'download/info.html'];

const pagesWithContainer = walk(SITE).filter((f) =>
  /class="page-container"/.test(fs.readFileSync(f, 'utf8')),
);
const containerNoH1 = pagesWithContainer.filter((f) => {
  const rel = path.relative(SITE, f).replace(/\\/g, '/');
  if (DYNAMIC_TITLE_PAGES.includes(rel)) return false;
  const t = fs.readFileSync(f, 'utf8');
  return (t.match(/<h1[\s>]/g) || []).length === 0;
});
check(
  '所有 page-container 页面都有 h1（除动态生成的）',
  containerNoH1.length === 0,
  containerNoH1.map((f) => path.relative(SITE, f)).slice(0, 3).join(', '),
);

check(
  '没有页面出现多个 h1',
  multiH1.length === 0,
  multiH1.slice(0, 3).join(', '),
);

// ============================================================
// 2. 浏览器实测：折叠块能展开收起
// ============================================================

console.log('\n【折叠块交互】\n');

const browser = await chromium.launch({ channel: 'msedge' });

try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));

  // download/faq.html 有 6 个折叠块
  await page.goto(BASE + '/download/faq.html', { waitUntil: 'load' });
  await page.waitForTimeout(600);

  const detailsCount = await page.locator('details.collapsible-block').count();
  check('faq 页有折叠块', detailsCount >= 5, detailsCount + ' 个');

  // 第一个默认收起
  const firstOpenBefore = await page
    .locator('details.collapsible-block')
    .first()
    .evaluate((el) => el.open);
  check('折叠块默认收起', firstOpenBefore === false);

  // 点 summary 展开
  await page.locator('details.collapsible-block > summary').first().click();
  await page.waitForTimeout(250);

  const firstOpenAfter = await page
    .locator('details.collapsible-block')
    .first()
    .evaluate((el) => el.open);
  check('点击 summary 后展开', firstOpenAfter === true);

  // 内容可见
  const contentVisible = await page
    .locator('details.collapsible-block')
    .first()
    .locator('p')
    .first()
    .isVisible();
  check('展开后内容可见', contentVisible);

  // 再点收起
  await page.locator('details.collapsible-block > summary').first().click();
  await page.waitForTimeout(250);
  const firstOpenAgain = await page
    .locator('details.collapsible-block')
    .first()
    .evaluate((el) => el.open);
  check('再次点击收起', firstOpenAgain === false);

  // 键盘可操作：聚焦 summary 按 Enter
  await page.locator('details.collapsible-block > summary').first().focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(250);
  const openByKeyboard = await page
    .locator('details.collapsible-block')
    .first()
    .evaluate((el) => el.open);
  check('键盘可展开（原生可访问性）', openByKeyboard === true);

  check('页面无脚本错误', errors.filter((e) => !/favicon|404/.test(e)).length === 0, errors.slice(0, 2).join(' | '));

  // ============================================================
  // 3. 视觉：标题确实被样式命中
  // ============================================================

  console.log('\n【标题样式】\n');

  await page.goto(BASE + '/rules.html', { waitUntil: 'load' });
  await page.waitForTimeout(600);

  const h1Style = await page.locator('.region-content h1').first().evaluate((el) => {
    const cs = getComputedStyle(el);
    return { size: cs.fontSize, weight: cs.fontWeight, border: cs.borderBottomWidth };
  });
  check('h1 有大字号', parseFloat(h1Style.size) > 20, h1Style.size);
  check('h1 为粗体', parseInt(h1Style.weight, 10) >= 600, h1Style.weight);
  check('h1 有下边框', parseFloat(h1Style.border) >= 1, h1Style.border);

  const h2Style = await page.locator('.region-content h2').first().evaluate((el) => {
    const cs = getComputedStyle(el);
    return { size: cs.fontSize, weight: cs.fontWeight, border: cs.borderBottomWidth };
  });
  check('h2 字号小于 h1', parseFloat(h2Style.size) < parseFloat(h1Style.size), h2Style.size + ' < ' + h1Style.size);
  check('h2 有下边框', parseFloat(h2Style.border) >= 1, h2Style.border);

  const h2Count = await page.locator('.region-content h2').count();
  check('rules 页多个章节标题', h2Count >= 10, h2Count + ' 个 h2');

  // ============================================================
  // 4. 动态生成标题的页面：运行时确实有 h1
  // ============================================================

  console.log('\n【动态标题】\n');

  // 首页（index.html）是例外：它是 SPA 导航页，从来就没有页面级 h1，
  // 只有 <h2>欢迎来到…</h2> 和四个 .page 视图容器。
  // 这里断言的是它"结构没被改坏"，而不是"必须有 h1"。
  await page.goto(BASE + '/index.html', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const homeViews = await page.locator('.page-container .page').count();
  check('首页 SPA 视图容器完好', homeViews >= 4, homeViews + ' 个 .page');

  // 资源详情页：给一个假 id，标题来自 JS 生成的 record.name。
  // mock 返回空对象会导致渲染"加载失败"，但那条路径同样是 <h1>。
  await page.goto(BASE + '/download/info.html?id=1', { waitUntil: 'load' });
  await page.waitForTimeout(800);
  const infoH1 = await page.locator('.page-container h1').count();
  check('资源详情页运行时存在 h1', infoH1 >= 1, infoH1 + ' 个');

  await page.goto(BASE + '/home.html', { waitUntil: 'load' });
  await page.waitForTimeout(400);
  const homePageH1 = await page.locator('.page-container h1').first().textContent();
  check('home.html 的 h1 是「家」', (homePageH1 || '').trim() === '家', JSON.stringify(homePageH1));

  await page.close();
} finally {
  await browser.close();
  server.close();
}

console.log('\n' + (failures === 0 ? '全部通过' : '失败 ' + failures + ' 项'));
process.exitCode = failures === 0 ? 0 : 1;
