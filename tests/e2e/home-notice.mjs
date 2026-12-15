// 首页公告的时间显示
//
// 公告是 index.html 里手写的静态 <li>。加了 <time> 后要确认：
//   1. 时间真的渲染出来，格式 YYYY-MM-DD
//   2. 与公告正文同一行（不是被挤到下一行）
//   3. 时间比正文淡、比正文小 —— 不抢注意力
//   4. 公告板是普通灰边卡片，不是正文里那种红色警告条
//   5. 多条公告时每条都遵守上面几条（曾经只有一条，改成两条后
//      第一条的回归就没人守了）
//
// 最后一条是回归：首页公告曾用 .notice-box 类名，与 common.css 里
// .region-content .notice-box（红色左边线的正文提示框）同名不同义。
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

const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 100)));

await page.route('**/api/**', (r) => {
  const u = new URL(r.request().url()).pathname;
  if (u === '/api/account/bootstrap') return r.fulfill({ json: { user: null } });
  if (u === '/api/meta/roles') return r.fulfill({ json: { roles: null } });
  if (u === '/api/page') return r.fulfill({ json: { pages: [] } });
  return r.fulfill({ json: {} });
});

await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'load' });
await page.waitForTimeout(1200);

const info = await page.evaluate(() => {
  const items = Array.from(document.querySelectorAll('.home-notice-item'));
  const box = document.querySelector('.home-notice-box');
  if (!box || !items.length) return { found: false };

  const cs = (el) => getComputedStyle(el);
  const bcs = cs(box);

  // 逐条量，不只看第一条 —— 新增的公告可能漏了 <time> 或结构写歪
  const rows = items.map((item) => {
    const time = item.querySelector('.home-notice-time');
    const text = item.querySelector('.home-notice-text');
    if (!time || !text) return { incomplete: true, itemText: item.innerText.trim().slice(0, 40) };

    const ir = item.getBoundingClientRect();
    const tr = time.getBoundingClientRect();
    const xr = text.getBoundingClientRect();

    return {
      incomplete: false,
      timeText: time.textContent.trim(),
      dateTime: time.getAttribute('datetime'),
      tagName: time.tagName,
      itemText: item.innerText.replace(/\s+/g, ' ').trim(),
      sameRow: Math.abs(tr.top - xr.top) < 8,
      timeAtRight: tr.left > xr.right - 2,
      timeFontSize: parseFloat(cs(time).fontSize),
      textFontSize: parseFloat(cs(text).fontSize),
      timeNoWrap: cs(time).whiteSpace === 'nowrap',
      itemWidth: Math.round(ir.width),
    };
  });

  const first = rows[0];
  return {
    found: true,
    rows,
    count: rows.length,
    boxBorderLeftWidth: bcs.borderLeftWidth,
    boxBorderTopWidth: bcs.borderTopWidth,
    boxBorderLeftColor: bcs.borderLeftColor,
    hasOldClass: !!document.querySelector('.notice-item, .notice-list'),
    // 向后兼容旧断言：第一条的字段平铺在顶层
    timeText: first && first.timeText,
    dateTime: first && first.dateTime,
    tagName: first && first.tagName,
    itemText: first && first.itemText,
    sameRow: first && first.sameRow,
    timeAtRight: first && first.timeAtRight,
    timeFontSize: first && first.timeFontSize,
    textFontSize: first && first.textFontSize,
    timeNoWrap: first && first.timeNoWrap,
    itemWidth: first && first.itemWidth,
  };
});

console.log('\n=== 公告渲染 ===');
console.log(JSON.stringify(info, null, 1));

check('公告条目存在', info.found);
check('公告条数 ≥ 1', info.count >= 1, String(info.count));

// 逐条验：新增一条公告时，最容易漏的是 <time> 与结构
for (let i = 0; i < (info.rows || []).length; i++) {
  const r = info.rows[i];
  const label = '第 ' + (i + 1) + ' 条';
  check(label + ' 结构完整（有 text 与 time）', r.incomplete === false, r.itemText || '');
  if (r.incomplete) continue;
  check(label + ' 时间格式 YYYY-MM-DD', /^\d{4}-\d{2}-\d{2}$/.test(r.timeText), r.timeText);
  check(label + ' 用了语义标签 <time>', r.tagName === 'TIME', r.tagName);
  check(label + ' datetime 与文本一致', r.dateTime === r.timeText, r.dateTime + ' vs ' + r.timeText);
  check(label + ' 时间与正文同一行', r.sameRow);
  check(label + ' 时间在正文右侧', r.timeAtRight);
  check(label + ' 时间字号小于正文', r.timeFontSize < r.textFontSize, r.timeFontSize + ' vs ' + r.textFontSize);
  check(label + ' 时间不折行', r.timeNoWrap);
}

// 公告按日期倒序排，第一条是最新的。这里断言的是"最新那条的正文"，
// 不是某个固定文案 —— 加新公告时只需要改这一处期望值。
check('最新公告正文完整', info.itemText.indexOf('沙盒站现已开放') !== -1, info.itemText);
// 同时确认历史公告还在，避免加新条目时把旧的挤掉
const allTexts = (info.rows || []).map((r) => r.itemText || '').join(' ');
check('历史公告保留：本站正式成立', allTexts.indexOf('本站正式成立') !== -1);
check('页面无脚本错误', errors.length === 0, errors.slice(0, 2).join(' | '));

// 公告板不能被正文警告条的样式污染
check(
  '公告板左边框是细线，不是红色警告条',
  parseFloat(info.boxBorderLeftWidth) <= 1,
  info.boxBorderLeftWidth + ' ' + info.boxBorderLeftColor,
);
check(
  '四条边框等宽（普通卡片，不是单边强调）',
  info.boxBorderLeftWidth === info.boxBorderTopWidth,
  'left=' + info.boxBorderLeftWidth + ' top=' + info.boxBorderTopWidth,
);
check('旧类名已清除', info.hasOldClass === false);

// 窄屏下也不能挤坏
await page.setViewportSize({ width: 360, height: 800 });
await page.waitForTimeout(500);
const narrow = await page.evaluate(() => {
  const item = document.querySelector('.home-notice-item');
  const time = document.querySelector('.home-notice-time');
  if (!item || !time) return { missing: true };
  const r = item.getBoundingClientRect();
  const tr = time.getBoundingClientRect();
  return {
    timeVisible: tr.width > 0 && tr.height > 0,
    overflowRight: tr.right > r.right + 1,
    itemWidth: Math.round(r.width),
  };
});
console.log('\n=== 窄屏 360px ===');
console.log(JSON.stringify(narrow));
check('窄屏下时间仍可见', narrow.timeVisible === true);
check('窄屏下时间不溢出容器', narrow.overflowRight === false);

await page.setViewportSize({ width: 1280, height: 900 });
await page.waitForTimeout(400);
const panel = await page.$('.home-section');
if (panel) {
  await page.screenshot({ path: path.join(__dirname, '..', 'screenshots', 'home-notice.png') });
}

await browser.close();
server.close();
console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
if (failures) process.exitCode = 1;
