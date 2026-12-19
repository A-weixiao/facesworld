// 验证邮箱/验证码两行的实际布局尺寸
//
// 要求：邮箱独占一行；验证码与「获取验证码」各占一半。
// 这里量真实像素，不靠肉眼。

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

for (const width of [1280, 480, 360]) {
  const p = await browser.newPage({ viewport: { width, height: 900 } });
  await p.route('**/api/**', r => {
    const u = new URL(r.request().url()).pathname;
    if (u === '/api/account/bootstrap') return r.fulfill({ json: { user: null } });
    if (u === '/api/meta/roles') return r.fulfill({ json: { roles: null } });
    return r.fulfill({ json: {} });
  });
  await p.route('https://challenges.cloudflare.com/**', r =>
    r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));

  await p.goto('http://127.0.0.1:' + port + '/regions.html', { waitUntil: 'load' });
  await p.waitForFunction('window.fw && typeof window.fw.openAuth === "function"', { timeout: 20000 });
  await p.evaluate(() => window.fw.openAuth('register'));
  await p.waitForTimeout(400);

  const m = await p.evaluate(() => {
    const rect = el => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
    const email = document.getElementById('authEmail');
    const code = document.getElementById('authEmailCode');
    const send = document.getElementById('authSendCodeBtn');
    const box = document.querySelector('.auth-box');
    return {
      box: rect(box),
      email: rect(email),
      code: rect(code),
      send: rect(send),
      emailRow: rect(email.parentNode),
      codeRow: rect(code.parentNode),
      emailPlaceholder: email.placeholder,
      codePlaceholder: code.placeholder,
      // 浮动标签的文字（输入框的 placeholder 现在是透明的）
      emailLabel: (email.parentNode.querySelector('.auth-float-label') || {}).textContent || '',
      codeLabel: (code.parentNode.querySelector('.auth-float-label') || {}).textContent || '',
      sendText: send.textContent,
      codeRowDisplay: getComputedStyle(code.parentNode).display,
    };
  });

  console.log('\n=== 视口 ' + width + 'px ===');
  console.log('  弹窗   ' + JSON.stringify(m.box));
  console.log('  邮箱行 ' + JSON.stringify(m.emailRow) + '  输入框 ' + JSON.stringify(m.email));
  console.log('  验证行 ' + JSON.stringify(m.codeRow) + '  display=' + m.codeRowDisplay);
  console.log('    ├ 验证码 ' + JSON.stringify(m.code));
  console.log('    └ 获取码 ' + JSON.stringify(m.send) + '  "' + m.sendText + '"');
  console.log('  placeholder: 邮箱="' + m.emailPlaceholder + '" 验证码="' + m.codePlaceholder + '"');

  // 断言
  check('邮箱行：输入框占满整行', Math.abs(m.email.w - m.emailRow.w) <= 1,
    m.email.w + ' vs 行宽 ' + m.emailRow.w);
  check('邮箱行：按钮不在这一行', m.emailRow.h < m.codeRow.h * 1.6);

  const half = (m.codeRow.w - 8) / 2; // 减去 8px gap
  check('验证码行：两半等宽（各 ' + Math.round(half) + 'px）',
    Math.abs(m.code.w - m.send.w) <= 2,
    '输入框 ' + m.code.w + ' / 按钮 ' + m.send.w);
  check('验证码行：加起来铺满且留有间距',
    m.code.w + m.send.w + 8 <= m.codeRow.w + 2,
    (m.code.w + m.send.w + 8) + ' <= ' + m.codeRow.w);

  // 文案：邮箱 / 验证码（原来是「邮箱地址」「输入验证码」，统一搜索那轮改成更短的）
  // 输入框的 placeholder 现在是透明的（真正显示的是 .auth-float-label），
  // 断言标签文字。
  check('文案：邮箱', m.emailLabel === '邮箱', m.emailLabel);
  check('文案：验证码', m.codeLabel === '验证码', m.codeLabel);
  check('文案：获取验证码', m.sendText === '获取验证码', m.sendText);
  check('按钮文字未被压断', m.send.h <= m.code.h + 2, '码 ' + m.code.h + ' / 钮 ' + m.send.h);

  await p.screenshot({ path: path.join(__dirname, '..', 'screenshots', 'auth-layout-' + width + '.png') });
  await p.close();
}

await browser.close();
server.close();

console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
if (failures) process.exitCode = 1;
