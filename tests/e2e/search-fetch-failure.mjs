// search.html 的 /api/search 请求失败时会怎样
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

const rejections = [];
page.on('pageerror', (e) => rejections.push(String(e.message).slice(0, 100)));

await page.addInitScript(() => {
  window.__unhandled = [];
  window.addEventListener('unhandledrejection', (e) => {
    window.__unhandled.push(String((e.reason && e.reason.message) || e.reason).slice(0, 100));
  });
});

await page.route('**/api/**', (r) => {
  const u = new URL(r.request().url()).pathname;
  if (u === '/api/account/bootstrap') return r.fulfill({ json: { user: null } });
  if (u === '/api/meta/roles') return r.fulfill({ json: { roles: null } });
  if (u === '/api/page') {
    return r.fulfill({ json: { pages: [{ path: '/a.html', title: 'A', tags: [] }] } });
  }
  if (u === '/api/search') {
    // 接口 500，返回非 JSON
    return r.fulfill({ status: 500, contentType: 'text/html', body: '<html>err</html>' });
  }
  return r.fulfill({ json: {} });
});

await page.goto('http://127.0.0.1:' + port + '/search.html', { waitUntil: 'load' });
await page.waitForTimeout(1200);

// 统一搜索页改成了「回车或点按钮才搜索」（不再有输入防抖自动搜），
// 所以这里必须显式按回车才会真的发 /api/search 请求。
await page.fill('#keywordInput', '测试');
await page.press('#keywordInput', 'Enter');
await page.waitForTimeout(1500);

const st = await page.evaluate(() => ({
  unhandled: window.__unhandled || [],
  resultItems: document.querySelectorAll('.result-item').length,
  resultsHtml: (document.getElementById('results') || {}).innerHTML
    ? document.getElementById('results').innerHTML.slice(0, 100)
    : '',
  stats: (document.getElementById('stats') || {}).textContent || '',
}));

console.log('\n  未捕获的 rejection: ' + JSON.stringify(st.unhandled));
console.log('  结果区内容: ' + JSON.stringify(st.resultsHtml));
console.log('  统计行: ' + JSON.stringify(st.stats));

check(
  '/api/search 失败时没有未捕获 rejection',
  st.unhandled.length === 0,
  JSON.stringify(st.unhandled),
);
check(
  '页面给出了某种反馈（不是空白）',
  st.resultsHtml.length > 0 || st.stats.indexOf('失败') !== -1,
  'results=' + st.resultsHtml.length + ' stats=' + st.stats,
);

await browser.close();
server.close();
console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
if (failures) process.exitCode = 1;
