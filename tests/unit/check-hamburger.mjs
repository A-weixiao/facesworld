// 汉堡按钮精简后的视觉与交互验证
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');
const SHOTS = path.join(__dirname, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

let failures = 0;
function check(name, cond, detail) {
  if (!cond) failures++;
  console.log((cond ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let p = decodeURIComponent(url.pathname);
  if (p.startsWith('/api/')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"pages":[],"user":null}');
    return;
  }
  if (p === '/') p = '/index.html';
  let f = path.join(SITE, p);
  if (!fs.existsSync(f) && fs.existsSync(f + '.html')) f = f + '.html';
  if (fs.existsSync(f) && fs.statSync(f).isFile()) {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    res.end(fs.readFileSync(f));
    return;
  }
  res.writeHead(404);
  res.end('nf');
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = 'http://127.0.0.1:' + server.address().port;

const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

await page.goto(BASE + '/rules.html', { waitUntil: 'load' });
await page.waitForTimeout(900);

// ---- 结构：按钮是空的 ----
const btnInfo = await page.locator('#sidebarToggle').evaluate((el) => ({
  childElements: el.children.length,
  childNodes: el.childNodes.length,
}));
check('按钮内无子元素', btnInfo.childElements === 0, JSON.stringify(btnInfo));

// ---- 视觉：伪元素确实画出了线 ----
const pseudo = await page.locator('#sidebarToggle').evaluate((el) => {
  const b = getComputedStyle(el, '::before');
  const a = getComputedStyle(el, '::after');
  return {
    beforeContent: b.content,
    beforeWidth: b.width,
    beforeHeight: b.height,
    beforeBg: b.backgroundColor,
    afterContent: a.content,
    afterWidth: a.width,
    afterHeight: a.height,
    afterBg: a.backgroundColor,
  };
});

check('::before 有内容', pseudo.beforeContent !== 'none' && pseudo.beforeContent !== '', pseudo.beforeContent);
check('::before 是 24x2 的线', pseudo.beforeWidth === '24px' && pseudo.beforeHeight === '2px', pseudo.beforeWidth + 'x' + pseudo.beforeHeight);
check('::before 有色', pseudo.beforeBg !== 'rgba(0, 0, 0, 0)', pseudo.beforeBg);
check('::after 有内容', pseudo.afterContent !== 'none' && pseudo.afterContent !== '', pseudo.afterContent);
check('::after 是 24x2 的线', pseudo.afterWidth === '24px' && pseudo.afterHeight === '2px', pseudo.afterWidth + 'x' + pseudo.afterHeight);

// ---- 交互：点击切换侧栏 ----
const beforeCollapsed = await page.evaluate(() =>
  document.documentElement.classList.contains('sidebar-collapsed'),
);

await page.locator('#sidebarToggle').click();
await page.waitForTimeout(450);

const afterCollapsed = await page.evaluate(() =>
  document.documentElement.classList.contains('sidebar-collapsed'),
);
check('点击切换折叠状态', beforeCollapsed !== afterCollapsed, beforeCollapsed + ' → ' + afterCollapsed);

// ---- X 形：展开态下两条线旋转 ----
await page.waitForTimeout(200);
const rotated = await page.locator('#sidebarToggle').evaluate((el) => {
  const b = getComputedStyle(el, '::before').transform;
  const a = getComputedStyle(el, '::after').transform;
  return { before: b, after: a };
});
const hasRotate = (t) => t && t !== 'none' && !/^matrix\(1, 0, 0, 1, 0, -?\d+\)$/.test(t);
check('展开态有一条线被旋转', hasRotate(rotated.before) || hasRotate(rotated.after), JSON.stringify(rotated));

// ---- 位置：展开/收起时按钮位置移动 ----
const posExpanded = await page.locator('#sidebarToggle').evaluate((el) => el.getBoundingClientRect().left);
await page.locator('#sidebarToggle').click();
await page.waitForTimeout(500);
const posCollapsed = await page.locator('#sidebarToggle').evaluate((el) => el.getBoundingClientRect().left);
check('按钮随侧栏状态移动', Math.abs(posExpanded - posCollapsed) > 50, posExpanded + ' → ' + posCollapsed);

// ---- 截图 ----
await page.goto(BASE + '/rules.html', { waitUntil: 'load' });
await page.waitForTimeout(800);
await page.screenshot({
  path: path.join(SHOTS, 'hamburger-expanded.png'),
  clip: { x: 0, y: 0, width: 400, height: 120 },
});

await page.locator('#sidebarToggle').click();
await page.waitForTimeout(500);
await page.screenshot({
  path: path.join(SHOTS, 'hamburger-collapsed.png'),
  clip: { x: 0, y: 0, width: 400, height: 120 },
});
console.log('截图已保存');

// ---- 移动端：小屏下按钮仍可用 ----
await page.setViewportSize({ width: 390, height: 800 });
await page.goto(BASE + '/rules.html', { waitUntil: 'load' });
await page.waitForTimeout(700);

const mobileVisible = await page.locator('#sidebarToggle').isVisible();
check('移动端按钮可见', mobileVisible);

// 注意方向：小屏默认是"已折叠"，点一下是**展开**。
// 断言用"状态发生变化"，不写死具体值 —— 否则桌面/移动两种默认值会打架。
const mobileBefore = await page.evaluate(() =>
  document.documentElement.classList.contains('sidebar-collapsed'),
);
await page.locator('#sidebarToggle').click();
await page.waitForTimeout(450);
const mobileAfter = await page.evaluate(() =>
  document.documentElement.classList.contains('sidebar-collapsed'),
);
check('移动端可切换侧栏', mobileBefore !== mobileAfter, mobileBefore + ' → ' + mobileAfter);

await page.screenshot({
  path: path.join(SHOTS, 'hamburger-mobile.png'),
  clip: { x: 0, y: 0, width: 390, height: 120 },
});

await browser.close();
server.close();

console.log('\n' + (failures === 0 ? '全部通过' : '失败 ' + failures + ' 项'));
process.exitCode = failures === 0 ? 0 : 1;
