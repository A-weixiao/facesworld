// account.js 交互联动：Turnstile、验证码倒计时、重复提交
//
// 这几处是"看起来能用但实际会卡住用户"的地方，单独验。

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
const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });

await p.route('**/api/**', r => {
  const u = new URL(r.request().url()).pathname;
  if (u === '/api/account/bootstrap') return r.fulfill({ json: { user: null } });
  if (u === '/api/meta/roles') return r.fulfill({ json: { roles: null } });
  if (u === '/api/account/send-email-code') return r.fulfill({ json: { success: true } });
  return r.fulfill({ json: {} });
});
// Turnstile 脚本用空实现替代，避免真实外网依赖
await p.route('https://challenges.cloudflare.com/**', r =>
  r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }),
);

await p.goto('http://127.0.0.1:' + port + '/regions.html', { waitUntil: 'load' });
await p.waitForFunction('window.fw && typeof window.fw.openAuth === "function"', { timeout: 20000 });

await p.evaluate(() => window.fw.openAuth('register'));
await p.waitForTimeout(400);

// ---- Turnstile 与提交按钮联动 ----
const steps = await p.evaluate(() => {
  const btn = document.getElementById('authSubmit');
  const chk = document.getElementById('authAgreeCheck');
  const out = [];
  out.push({ step: '初始（未勾选未验证）', disabled: btn.disabled });
  chk.checked = true; chk.dispatchEvent(new Event('change'));
  out.push({ step: '勾选协议', disabled: btn.disabled });
  window.onTurnstileSuccess('fake-token');
  out.push({ step: '验证通过', disabled: btn.disabled });
  window.onTurnstileExpire();
  out.push({ step: '验证过期', disabled: btn.disabled });
  window.onTurnstileSuccess('t2');
  chk.checked = false; chk.dispatchEvent(new Event('change'));
  out.push({ step: '取消勾选', disabled: btn.disabled });
  return out;
});
console.log('=== Turnstile 与提交按钮联动 ===');
for (const s of steps) console.log('  ' + s.step.padEnd(18) + ' 提交按钮 disabled=' + s.disabled);

// ---- 验证码倒计时 ----
console.log('\n=== 验证码倒计时 ===');
const cd = await p.evaluate(async () => {
  const btn = document.getElementById('authSendCodeBtn');
  document.getElementById('authEmail').value = 'test@example.com';
  btn.click();
  await new Promise(r => setTimeout(r, 300));
  const after1 = { text: btn.textContent, disabled: btn.disabled };
  btn.click(); // 倒计时期间再点
  await new Promise(r => setTimeout(r, 300));
  return { after1, after2: { text: btn.textContent, disabled: btn.disabled } };
});
console.log('  首次点击后 : ' + JSON.stringify(cd.after1));
console.log('  倒计时中再点: ' + JSON.stringify(cd.after2));

// ---- 快速连点提交（防重复）----
console.log('\n=== 注册防重复提交 ===');
const dup = await p.evaluate(async () => {
  document.getElementById('authUsername').value = 'goodname';
  document.getElementById('authPassword').value = 'password123';
  document.getElementById('authEmail').value = 'a@b.com';
  document.getElementById('authEmailCode').value = '123456';
  document.getElementById('authAgreeCheck').checked = true;
  window._turnstileToken = 'tok';
  window._authOpenedAt = Date.now() - 5000; // 绕过 1.5 秒防抖
  const btn = document.getElementById('authSubmit');
  btn.disabled = false;
  btn.click();
  const first = { text: btn.textContent, disabled: btn.disabled };
  btn.click();
  const second = { text: btn.textContent, disabled: btn.disabled };
  await new Promise(r => setTimeout(r, 400));
  return { first, second };
});
console.log('  第一次点击后: ' + JSON.stringify(dup.first));
console.log('  立刻再点一次: ' + JSON.stringify(dup.second));

// ---- 太快提交（1.5 秒防抖）----
console.log('\n=== 打开过快提交 ===');
const fast = await p.evaluate(async () => {
  window.fw.openAuth('register');
  await new Promise(r => setTimeout(r, 100));
  document.getElementById('authUsername').value = 'goodname';
  document.getElementById('authPassword').value = 'password123';
  document.getElementById('authEmail').value = 'a@b.com';
  document.getElementById('authEmailCode').value = '123456';
  document.getElementById('authAgreeCheck').checked = true;
  window._turnstileToken = 'tok';
  const btn = document.getElementById('authSubmit');
  btn.disabled = false;
  btn.click();
  await new Promise(r => setTimeout(r, 200));
  return document.getElementById('authError').textContent;
});
console.log('  错误提示: ' + JSON.stringify(fast));

await browser.close();
server.close();
