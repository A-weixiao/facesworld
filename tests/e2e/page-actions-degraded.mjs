// 工具卡片加载失败时的可见提示
//
// 背景：js/page-actions.js 整条 Promise 链有 .catch，但它只 console.error，
// 界面上什么也没有。拿不到页面记录时（断网 / 接口 5xx / JSON 坏掉），
// 底部工具卡片区会**整块消失**且不留任何说明 —— 用户只知道"这里本来有东西"。
//
// 这条测试把"失败也要有可见交代"钉住。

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

let failures = 0;
function check(name, ok, detail) {
  if (!ok) failures++;
  console.log((ok ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

async function openWith(mode) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await p.route('**/api/**', r => {
    const u = new URL(r.request().url()).pathname;
    if (u === '/api/account/bootstrap') return r.fulfill({ json: { user: null } });
    if (u === '/api/meta/roles') return r.fulfill({ json: { roles: null } });
    if (u === '/api/page') {
      if (mode === 'abort') return r.abort('failed');
      if (mode === '500') return r.fulfill({ status: 500, body: 'boom' });
      if (mode === 'badjson') return r.fulfill({ status: 200, contentType: 'application/json', body: 'not json' });
    }
    return r.fulfill({ json: {} });
  });
  await p.goto('http://127.0.0.1:' + port + '/regions.html', { waitUntil: 'load' });
  await p.waitForTimeout(2200);
  return p;
}

// ---- 断网 ----
{
  const p = await openWith('abort');
  const s = await p.evaluate(() => {
    const box = document.querySelector('.page-actions-error');
    if (!box) return { shown: false };
    const r = box.getBoundingClientRect();
    return {
      shown: true,
      text: box.innerText.replace(/\s+/g, ' ').trim(),
      w: Math.round(r.width),
      h: Math.round(r.height),
      hasRetry: !!box.querySelector('#paRetry'),
    };
  });
  console.log('=== 断网 ===');
  console.log(JSON.stringify(s, null, 1));
  check('断网时显示失败提示', s.shown);
  check('提示文案可读', s.shown && s.text.indexOf('加载失败') !== -1, s.text);
  check('提供重试按钮', s.shown && s.hasRetry);
  check('提示条有实际尺寸', s.shown && s.w > 100 && s.h > 10, s.shown ? s.w + '×' + s.h : '');
  await p.screenshot({ path: path.join(__dirname, '..', 'screenshots', 'page-actions-error.png') });
  await p.close();
}

// ---- 接口 500 ----
{
  const p = await openWith('500');
  const shown = await p.evaluate(() => !!document.querySelector('.page-actions-error'));
  check('接口 500 时也显示提示', shown);
  await p.close();
}

// ---- 返回非法 JSON ----
{
  const p = await openWith('badjson');
  const shown = await p.evaluate(() => !!document.querySelector('.page-actions-error'));
  check('返回非法 JSON 时也显示提示', shown);
  await p.close();
}

// ---- 正常时不显示错误条 ----
{
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await p.route('**/api/**', r => {
    const u = new URL(r.request().url()).pathname;
    if (u === '/api/account/bootstrap') return r.fulfill({ json: { user: null } });
    if (u === '/api/meta/roles') return r.fulfill({ json: { roles: null } });
    if (u === '/api/page') {
      return r.fulfill({ json: { page: { path: '/regions.html', title: '区域', author: 'A_weixiao', authorId: 1, coAuthors: [], tags: [] } } });
    }
    return r.fulfill({ json: {} });
  });
  await p.goto('http://127.0.0.1:' + port + '/regions.html', { waitUntil: 'load' });
  await p.waitForTimeout(2200);
  const s = await p.evaluate(() => ({
    err: !!document.querySelector('.page-actions-error'),
    cards: document.querySelectorAll('.page-action-card').length,
  }));
  console.log('\n=== 正常 ===');
  console.log(JSON.stringify(s));
  check('正常时不显示错误条', s.err === false);
  check('正常时卡片渲染出来', s.cards > 0, s.cards + ' 张');
  await p.close();
}

await browser.close();
server.close();
console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
if (failures) process.exitCode = 1;
