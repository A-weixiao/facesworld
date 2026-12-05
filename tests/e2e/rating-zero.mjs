// 评分折叠块：0 分显示 "0" 而不是 "✕"
//
// 0 是一个真实评分（中立），不是"没有评分"。按钮上的 ✕ 保持不动 ——
// 那是「清空我的评分」这个动作。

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

const server = http.createServer(function (req, res) {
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

// 一个页面上有 1 / 0 / -1 三种评分
await page.route('**/api/**', r => {
  const u = new URL(r.request().url()).pathname;
  if (u === '/api/account/bootstrap') return r.fulfill({ json: { user: { id: 1, username: 'tester' } } });
  if (u === '/api/meta/roles') {
    return r.fulfill({
      json: { roles: { activeUserIds: [1, 2, 3], usernamesById: { 1: 'tester', 2: 'alice', 3: 'bob' } } },
    });
  }
  if (u === '/api/page') {
    return r.fulfill({
      json: { page: { path: '/regions.html', title: '区域', author: 'tester', authorId: 1, coAuthors: [], tags: [] } },
    });
  }
  if (u === '/api/page/ratings') {
    return r.fulfill({
      json: {
        score: 0,
        count: 3,
        myRating: 1,
        raters: [
          { userId: 1, username: 'tester', rating: 1 },
          { userId: 2, username: 'alice', rating: 0 },
          { userId: 3, username: 'bob', rating: -1 },
        ],
      },
    });
  }
  return r.fulfill({ json: {} });
});

await page.goto('http://127.0.0.1:' + port + '/regions.html', { waitUntil: 'load' });
await page.waitForTimeout(1500);

await page.click('#paRate');
await page.waitForTimeout(700);

// 展开评分人列表
await page.click('#paRateRatersToggle');
await page.waitForTimeout(500);

const info = await page.evaluate(() => {
  const rows = Array.from(document.querySelectorAll('.rate-rater'));
  return {
    rows: rows.map(function (r) {
      return {
        name: (r.querySelector('.rate-rater-name') || {}).textContent || '',
        score: (r.querySelector('.rate-rater-score') || {}).textContent || '',
        cls: (r.querySelector('.rate-rater-score') || {}).className || '',
      };
    }),
    buttons: {
      up: (document.getElementById('paRateUp') || {}).textContent,
      down: (document.getElementById('paRateDown') || {}).textContent,
      none: (document.getElementById('paRateNone') || {}).textContent,
    },
    total: (document.getElementById('paRateScore') || {}).textContent,
  };
});

console.log('=== 折叠块内容 ===');
for (const r of info.rows) console.log('  ' + r.name.padEnd(10) + r.score.padEnd(6) + r.cls);
console.log('=== 按钮 ===');
console.log('  ' + JSON.stringify(info.buttons));
console.log('  总分: ' + info.total);

check('中立评分显示 0', info.rows.some(r => r.score === '0'), JSON.stringify(info.rows.map(r => r.score)));
check('折叠块里没有 ✕', !info.rows.some(r => r.score === '✕'), JSON.stringify(info.rows.map(r => r.score)));
check('正分仍显示 +1', info.rows.some(r => r.score === '+1'));
check('负分仍显示 -1', info.rows.some(r => r.score === '-1'));
check('中立项有 neutral 类', info.rows.some(r => r.cls.indexOf('neutral') !== -1));

check('清空按钮仍然是 ✕（保持不变）', info.buttons.none === '✕', JSON.stringify(info.buttons.none));
check('加分按钮是 +', info.buttons.up === '+');
check('减分按钮是 −', info.buttons.down === '−');

// 立场的颜色
const colors = await page.evaluate(() => {
  const out = {};
  document.querySelectorAll('.rate-rater-score').forEach(function (el) {
    const cls = el.className.replace('rate-rater-score', '').trim();
    out[cls] = getComputedStyle(el).color;
  });
  return out;
});
console.log('=== 颜色 ===');
console.log('  ' + JSON.stringify(colors));
check('三种评分颜色不同',
  new Set(Object.values(colors)).size === Object.keys(colors).length,
  JSON.stringify(colors));

// 截评分面板本身（不是整页）——整页截图里面板常被 1-99 的列表挤出视口
const panel = await page.$('#paRatePanel');
if (panel) {
  await panel.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await panel.screenshot({ path: path.join(__dirname, '..', 'screenshots', 'rating-panel.png') });
}

await browser.close();
server.close();
console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
if (failures) process.exitCode = 1;
