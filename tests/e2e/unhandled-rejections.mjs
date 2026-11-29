// 抓未捕获的 Promise rejection
//
// 静态扫描只能猜"有没有 .catch"。这里让页面在网络全挂的情况下跑一遍，
// 记录浏览器真正报出来的 unhandledrejection。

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

const pages = [
  'regions.html', 'index.html', 'home.html', 'search.html', 'themes.html',
  'forum.html', 'users.html', 'rules.html', 'documents.html',
  'download/index.html', 'download/info.html', 'download/upload.html',
  'sandbox/index.html', 'sandbox/search.html',
  'admin/index.html', 'admin/users.html', 'admin/review.html',
];

const results = [];

for (const rel of pages) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });

  const rejections = [];
  const errors = [];

  await p.exposeFunction('__reportRejection', (msg) => {
    rejections.push(String(msg).slice(0, 200));
  });

  await p.addInitScript(() => {
    window.addEventListener('unhandledrejection', (e) => {
      const r = e.reason;
      window.__reportRejection((r && (r.message || r)) + '');
    });
    window.addEventListener('error', (e) => {
      // 只记脚本错误，忽略资源加载失败
      if (e.message) window.__reportRejection('error: ' + e.message);
    });
  });

  // 全部 API 挂掉，模拟网络异常
  await p.route('**/api/**', r => r.fulfill({ status: 500, body: 'boom' }));

  try {
    await p.goto('http://127.0.0.1:' + port + '/' + rel, { waitUntil: 'load', timeout: 20000 });
    await p.waitForTimeout(1500);
    // 触发常驻在页面上的动作：切视图、开面板
    await p.evaluate(() => {
      const btn = document.getElementById('paAuthor');
      if (btn && !btn.disabled) btn.click();
    });
    await p.waitForTimeout(600);
  } catch (e) {
    errors.push(String(e.message).slice(0, 120));
  }

  if (rejections.length || errors.length) {
    results.push({ rel, rejections, errors });
  }
  await p.close();
}

await browser.close();
server.close();

if (!results.length) {
  console.log('全部页面在 API 全挂的情况下都没有未捕获的 rejection。');
} else {
  console.log('发现 ' + results.length + ' 个页面有未捕获异常：\n');
  for (const r of results) {
    console.log('=== ' + r.rel);
    for (const x of r.rejections) console.log('    rejection: ' + x);
    for (const x of r.errors) console.log('    load error: ' + x);
  }
  process.exitCode = 1;
}
