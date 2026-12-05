// Esc 关闭登录弹窗的自检
//
// 同时确认：输入法组合中的 Esc 不会关弹窗、倒计时会被清掉。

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
await p.route('https://challenges.cloudflare.com/**', r =>
  r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));

await p.goto('http://127.0.0.1:' + port + '/regions.html', { waitUntil: 'load' });
await p.waitForFunction('window.fw && typeof window.fw.openAuth === "function"', { timeout: 20000 });

let failures = 0;
function check(name, ok, detail) {
  if (!ok) failures++;
  console.log((ok ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

// ---- 1. 焦点在用户名输入框时按 Esc ----
await p.evaluate(() => window.fw.openAuth('login'));
await p.waitForTimeout(300);
await p.click('#authUsername');
const before = await p.evaluate(() => !document.getElementById('authModal').hidden);
await p.keyboard.press('Escape');
await p.waitForTimeout(200);
const after = await p.evaluate(() => document.getElementById('authModal').hidden);
check('焦点在输入框时 Esc 能关', before === true && after === true, '打开=' + before + ' 关闭=' + after);

// ---- 2. 焦点在按钮上时按 Esc ----
await p.evaluate(() => window.fw.openAuth('login'));
await p.waitForTimeout(300);
await p.focus('#authSubmit');
await p.keyboard.press('Escape');
await p.waitForTimeout(200);
check('焦点在按钮上时 Esc 能关', await p.evaluate(() => document.getElementById('authModal').hidden));

// ---- 3. 弹窗关着时按 Esc 不影响页面 ----
const stillClosed = await p.evaluate(() => document.getElementById('authModal').hidden);
await p.keyboard.press('Escape');
await p.waitForTimeout(150);
check('弹窗已关时 Esc 不报错', await p.evaluate(() => document.getElementById('authModal').hidden) === stillClosed);

// ---- 4. 输入法组合中的 Esc 不关弹窗 ----
await p.evaluate(() => window.fw.openAuth('register'));
await p.waitForTimeout(300);
const composing = await p.evaluate(() => {
  const modal = document.getElementById('authModal');
  const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'isComposing', { value: true });
  document.dispatchEvent(ev);
  return { hidden: modal.hidden };
});
check('输入法组合中的 Esc 不关弹窗', composing.hidden === false, 'hidden=' + composing.hidden);
await p.keyboard.press('Escape');
await p.waitForTimeout(150);

// ---- 5. 关掉弹窗后倒计时真的被清 ----
const cd = await p.evaluate(async () => {
  window.fw.openAuth('register');
  await new Promise(r => setTimeout(r, 200));
  document.getElementById('authEmail').value = 'test@example.com';
  const btn = document.getElementById('authSendCodeBtn');
  btn.click();
  await new Promise(r => setTimeout(r, 300));
  const during = btn.textContent;
  // 关弹窗
  const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  document.dispatchEvent(ev);
  await new Promise(r => setTimeout(r, 150));
  const closed = document.getElementById('authModal').hidden;
  // 重新打开：openAuth 会重置文字
  window.fw.openAuth('register');
  await new Promise(r => setTimeout(r, 200));
  const reopened = document.getElementById('authSendCodeBtn').textContent;
  const enabled = !document.getElementById('authSendCodeBtn').disabled;
  window.fw.openAuth('login');
  return { during, closed, reopened, enabled };
});
check('倒计时中途显示秒数', /^\d+s$/.test(cd.during), cd.during);
check('Esc 关闭后重开，按钮恢复为「获取验证码」',
  cd.reopened === '获取验证码' && cd.enabled === true,
  'text=' + cd.reopened + ' enabled=' + cd.enabled);

await browser.close();
server.close();
console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
if (failures) process.exitCode = 1;
