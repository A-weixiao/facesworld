// 真实浏览器验证：staffBtn 的锁帖路径会不会因引用顺序出错
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

const server = http.createServer((req, res) => {
  let rel = decodeURIComponent(req.url.split('?')[0]);
  if (rel === '/') rel = '/index.html';
  if (!/\.[a-z0-9]+$/i.test(rel)) rel += '.html';
  const f = path.join(SITE, rel);
  if (!f.startsWith(SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    res.writeHead(404); res.end('nf'); return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

let failures = 0;
function check(name, ok, detail) {
  if (!ok) failures++;
  console.log((ok ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e.message).slice(0, 120)));

await page.route('**/api/**', (r) => {
  const u = new URL(r.request().url()).pathname;
  if (u === '/api/account/bootstrap') {
    return r.fulfill({ json: { user: { id: 1, username: 'mod', is_owner: true } } });
  }
  if (u === '/api/meta/roles') {
    return r.fulfill({ json: { roles: { activeUserIds: [1], owners: ['mod'], admins: [], usernamesById: { 1: 'mod' } } } });
  }
  if (u === '/api/forum') {
    return r.fulfill({
      json: {
        comments: [
          { id: 'c1', author: 'someone', authorId: 2, content: 'hi', ts: Date.now(), parentId: null },
        ],
      },
    });
  }
  return r.fulfill({ json: {} });
});

await page.goto('http://127.0.0.1:' + port + '/forum.html?path=regions.html', { waitUntil: 'load' });
await page.waitForTimeout(2000);

check('页面无脚本错误', pageErrors.length === 0, pageErrors.join(' | '));

// staffBtn 应当对 owner 可见
const staffVisible = await page.evaluate(() => {
  const b = document.getElementById('forumStaffBtn');
  return b ? getComputedStyle(b).display !== 'none' : false;
});
check('职员帖按钮对站长可见', staffVisible);

// 点击它，选「2」（锁帖），此时 replyTo 为 null
// 用 stub 替代 fw.ui.prompt，避免弹窗阻塞
await page.evaluate(() => {
  window.__alerts = [];
  window.fw.ui.prompt = async () => '2';
  window.fw.ui.alert = async (msg) => {
    window.__alerts.push(String(msg));
    return true;
  };
});

const before = pageErrors.length;
await page.click('#forumStaffBtn');
await page.waitForTimeout(600);

const alerts = await page.evaluate(() => window.__alerts || []);
const newErrors = pageErrors.slice(before);

console.log('\n  选「2」且未选回复目标时的提示: ' + JSON.stringify(alerts));
check('未选回复目标时给出提示', alerts.some((a) => a.includes('锁帖只能针对已有的讨论串')), JSON.stringify(alerts));
check('这条路径无脚本错误', newErrors.length === 0, newErrors.join(' | '));

// 选「1」（普通职员帖）应当填入模板
await page.evaluate(() => {
  window.__alerts = [];
  window.fw.ui.prompt = async () => '1';
});
await page.click('#forumStaffBtn');
await page.waitForTimeout(400);

const inputVal = await page.evaluate(() => document.getElementById('forumInput').value);
check('选「1」填入警告模板', inputVal.indexOf('职员帖：警告') !== -1, inputVal.slice(0, 40));

// 选「2」并先点回复
await page.evaluate(() => {
  window.__alerts = [];
  window.fw.ui.prompt = async () => '2';
});
// 点第一条评论的回复按钮
const replyBtn = await page.$('.forum-reply-btn');
if (replyBtn) {
  await replyBtn.click();
  await page.waitForTimeout(400);
  await page.click('#forumStaffBtn');
  await page.waitForTimeout(400);
  const v2 = await page.evaluate(() => document.getElementById('forumInput').value);
  check('选「2」且有回复目标时填入锁帖模板', v2.indexOf('职员帖：锁帖') !== -1, v2.slice(0, 40));
} else {
  check('选「2」且有回复目标时填入锁帖模板', false, '找不到回复按钮');
}

check('整个过程无脚本错误', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

await browser.close();
server.close();
console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
if (failures) process.exitCode = 1;
