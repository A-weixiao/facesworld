// account.js 边界情况自检
//
// 重点查"静默失败"与状态残留：这类问题在正常截图里看不出来。

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

const server = http.createServer(function (req, res) {
  let rel = decodeURIComponent(req.url.split('?')[0]);
  if (rel === '/') rel = '/index.html';
  if (!/\.[a-z0-9]+$/i.test(rel)) rel += '.html';
  const f = path.join(SITE, rel);
  if (!f.startsWith(SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('nf'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await chromium.launch({ channel: 'msedge' });

function mkPage(routes) {
  return browser.newPage({ viewport: { width: 1280, height: 900 } }).then(async p => {
    await p.route('**/api/**', r => {
      const u = new URL(r.request().url()).pathname;
      if (routes[u]) return routes[u](r);
      return r.fulfill({ json: {} });
    });
    return p;
  });
}

// ---- 1. 三个登录入口的弹窗差异 ----
console.log('=== 弹窗三种模式对比 ===');
for (const mode of ['login', 'register', 'email-login']) {
  const p = await mkPage({
    '/api/account/bootstrap': r => r.fulfill({ json: { user: null } }),
    '/api/meta/roles': r => r.fulfill({ json: { roles: null } }),
  });
  await p.goto('http://127.0.0.1:' + port + '/regions.html', { waitUntil: 'load' });
  await p.waitForTimeout(800);
  await p.evaluate(m => window.fw.openAuth(m), mode);
  await p.waitForTimeout(400);
  const info = await p.evaluate(() => {
    const m = document.getElementById('authModal');
    const vis = Array.from(m.querySelectorAll('input, button, .cf-turnstile, .auth-agree-row'))
      .filter(e => e.offsetParent !== null)
      .map(e => e.id || e.className.split(' ')[0] || e.tagName);
    return {
      title: document.getElementById('authTitle').textContent,
      submit: document.getElementById('authSubmit').textContent,
      disabled: document.getElementById('authSubmit').disabled,
      agreeVisible: document.getElementById('authAgreeRow').offsetParent !== null,
      emailToggle: document.getElementById('authEmailLoginToggle').textContent,
      emailToggleParentHidden: document.getElementById('authEmailLoginToggle').parentNode.hidden,
      visible: vis,
    };
  });
  console.log(mode + ': ' + JSON.stringify(info));
  await p.close();
}

// ---- 2. 表单校验：逐条错误文案 ----
console.log('\n=== 注册表单校验 ===');
{
  const p = await mkPage({
    '/api/account/bootstrap': r => r.fulfill({ json: { user: null } }),
    '/api/meta/roles': r => r.fulfill({ json: { roles: null } }),
  });
  await p.goto('http://127.0.0.1:' + port + '/regions.html', { waitUntil: 'load' });
  await p.waitForTimeout(800);
  await p.evaluate(() => window.fw.openAuth('register'));
  await p.waitForTimeout(300);

  const cases = [
    ['空用户名', 'ab', '', '', ''],
    ['用户名太短', 'ab', 'password123', 'a@b.com', '123456'],
    ['用户名非法字符', 'a b', 'password123', 'a@b.com', '123456'],
    ['全数字用户名', '12345', 'password123', 'a@b.com', '123456'],
    ['密码太短', 'goodname', 'short', 'a@b.com', '123456'],
    ['邮箱非法', 'goodname', 'password123', 'notanemail', '123456'],
    ['缺验证码', 'goodname', 'password123', 'a@b.com', ''],
  ];
  for (const [label, u, pw, em, code] of cases) {
    const msg = await p.evaluate(function (args) {
      document.getElementById('authUsername').value = args.u;
      document.getElementById('authPassword').value = args.pw;
      document.getElementById('authEmail').value = args.em;
      document.getElementById('authEmailCode').value = args.code;
      document.getElementById('authSubmit').disabled = false;
      document.getElementById('authSubmit').click();
      return new Promise(function (res) {
        setTimeout(function () {
          res(document.getElementById('authError').textContent);
        }, 80);
      });
    }, { u, pw, em, code });
    console.log('  ' + label.padEnd(14) + ' → ' + JSON.stringify(msg));
  }
  await p.close();
}

// ---- 3. 未登录时 /api/meta/roles 挂了，页面是否还能用 ----
console.log('\n=== 角色接口失败 ===');
{
  const p = await mkPage({
    '/api/account/bootstrap': r => r.fulfill({ json: { user: null } }),
    '/api/meta/roles': r => r.fulfill({ status: 500, json: { error: 'boom' } }),
  });
  const errs = [];
  p.on('pageerror', e => errs.push(String(e.message).slice(0, 100)));
  await p.goto('http://127.0.0.1:' + port + '/regions.html', { waitUntil: 'load' });
  await p.waitForTimeout(1200);
  const s = await p.evaluate(() => ({
    rolesLoaded: window.fw.rolesLoaded,
    rolesLoadFailed: window.fw.rolesLoadFailed,
    accountOk: !!document.getElementById('accountArea'),
    displayName: window.fw.displayName('nobody'),
    authorAlive: window.fw.authorIsAlive({ author: 'x' }),
    userLink: window.fw.userLink('x'),
  }));
  console.log('  ' + JSON.stringify(s));
  console.log('  页面错误: ' + (errs.length ? errs.join(' | ') : '无'));
  await p.close();
}

// ---- 4. 已注销作者 ----
console.log('\n=== 已注销作者显示 ===');
{
  const p = await mkPage({
    '/api/account/bootstrap': r => r.fulfill({ json: { user: null } }),
    '/api/meta/roles': r => r.fulfill({ json: { roles: { activeUserIds: [1], usernamesById: { 1: 'alive' } } } }),
  });
  await p.goto('http://127.0.0.1:' + port + '/regions.html', { waitUntil: 'load' });
  await p.waitForTimeout(1200);
  const s = await p.evaluate(() => ({
    aliveById: window.fw.displayNameById(1, 'old'),
    goneById: window.fw.displayNameById(99, 'ghost'),
    goneNoFallback: window.fw.displayNameById(99, ''),
    noId: window.fw.displayNameById(null, 'legacy'),
    avatarNormal: window.fw.renderAvatar('alice', 'acc-avatar', false),
    avatarDeleted: window.fw.renderAvatar('alice', 'acc-avatar', true),
  }));
  console.log(JSON.stringify(s, null, 1));
  await p.close();
}

await browser.close();
server.close();
