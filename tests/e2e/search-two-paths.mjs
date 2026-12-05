// search.html 的两套搜索逻辑冲突
//
// 页面里有两个搜索路径：
//   A. search()         —— 本地过滤 allPages，每条经 buildAllPages() 补了 textTitle
//   B. input 事件里的    —— 请求 /api/search，结果直接喂给 render()
//
// B 的结果没有 textTitle，而 sortPages() → compareTitle() 会读 a.textTitle
// 并调 .localeCompare —— 于是抛 TypeError。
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
page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 120)));

await page.route('**/api/**', (r) => {
  const u = new URL(r.request().url()).pathname;
  if (u === '/api/account/bootstrap') return r.fulfill({ json: { user: null } });
  if (u === '/api/meta/roles') return r.fulfill({ json: { roles: null } });
  if (u === '/api/page') {
    return r.fulfill({
      json: {
        pages: [
          { path: '/regions.html', title: '区域', tags: ['区域'] },
          { path: '/entities.html', title: '生物', tags: ['生物'] },
        ],
      },
    });
  }
  // /api/search 按生产的真实形状返回：没有 textTitle
  if (u === '/api/search') {
    return r.fulfill({
      json: {
        mode: 'title',
        results: [
          { path: '/regions.html', title: '区域', tags: ['区域'] },
        ],
      },
    });
  }
  return r.fulfill({ json: {} });
});

await page.goto('http://127.0.0.1:' + port + '/search.html', { waitUntil: 'load' });
await page.waitForTimeout(1500);

check('初始加载无脚本错误', errors.length === 0, errors.slice(0, 2).join(' | '));

// 初始列表应当渲染出来
const initial = await page.evaluate(() => document.querySelectorAll('.result-item').length);
check('初始列出所有页面', initial === 2, initial + ' 条');

// 触发 input 事件 —— 走 /api/search 那条路径
const before = errors.length;
await page.fill('#keywordInput', '区域');
await page.waitForTimeout(1200);

const after = errors.length;
const newErrors = errors.slice(before);

console.log('\n  输入关键词后新增的错误: ' + JSON.stringify(newErrors.slice(0, 3)));
console.log('  渲染条数: ' + (await page.evaluate(() => document.querySelectorAll('.result-item').length)));

check(
  '走 /api/search 时不抛 TypeError',
  newErrors.filter((e) => /textTitle|localeCompare|Cannot read/.test(e)).length === 0,
  newErrors.slice(0, 2).join(' | '),
);

// 排序切换（会再次经过 sortPages）
//
// 原生 <select> 被 core.js 的自定义下拉组件隐藏了（select.hidden = true），
// 所以不能用 selectOption。直接改值再派发 change —— 与组件点击后的行为一致。
const before2 = errors.length;
await page.evaluate(() => {
  const sel = document.getElementById('sortSelect');
  sel.value = 'title-asc';
  sel.dispatchEvent(new Event('change', { bubbles: true }));
});
await page.waitForTimeout(600);
const newErrors2 = errors.slice(before2);
check(
  '切换排序不抛错',
  newErrors2.length === 0,
  newErrors2.slice(0, 2).join(' | '),
);

await browser.close();
server.close();
console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
if (failures) process.exitCode = 1;
