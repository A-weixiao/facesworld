// account.js 功能自检
//
// 逐个验证它承诺的能力，并记录真实 UI 表现（文字、尺寸、位置）。
//
// 用法：node tests/e2e/account-probe.mjs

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

// -------- 场景 1：未登录 --------
{
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await p.route('**/api/**', r => {
    const u = new URL(r.request().url()).pathname;
    if (u === '/api/account/bootstrap') return r.fulfill({ json: { user: null } });
    if (u === '/api/meta/roles') return r.fulfill({ json: { roles: null } });
    return r.fulfill({ json: {} });
  });
  await p.goto('http://127.0.0.1:' + port + '/regions.html', { waitUntil: 'load' });
  await p.waitForTimeout(1000);

  const s = await p.evaluate(() => {
    const area = document.getElementById('accountArea');
    const btns = area ? Array.from(area.querySelectorAll('button')) : [];
    const r = area ? area.getBoundingClientRect() : null;
    return {
      exists: !!area,
      buttons: btns.map(b => b.textContent),
      rect: r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null,
      modalHidden: document.getElementById('authModal').hidden,
    };
  });
  console.log('=== 未登录 ===');
  console.log(JSON.stringify(s, null, 1));

  // 点「登录」看弹窗
  await p.click('#accLogin');
  await p.waitForTimeout(400);
  const modal = await p.evaluate(() => {
    const m = document.getElementById('authModal');
    const rows = Array.from(m.querySelectorAll('.auth-row'));
    const visible = rows.filter(r => r.offsetParent !== null);
    return {
      hidden: m.hidden,
      title: document.getElementById('authTitle').textContent,
      submit: document.getElementById('authSubmit').textContent,
      submitDisabled: document.getElementById('authSubmit').disabled,
      switchText: document.getElementById('authSwitch').textContent,
      visibleRows: visible.length,
      fields: Array.from(m.querySelectorAll('input,button')).filter(e => e.offsetParent !== null).map(e => e.placeholder || e.textContent),
      boxRect: (() => { const b = m.querySelector('.auth-box').getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height) }; })(),
    };
  });
  console.log('--- 点「登录」后弹窗 ---');
  console.log(JSON.stringify(modal, null, 1));
  await p.screenshot({ path: path.join(__dirname, '..', 'screenshots', 'account-login-modal.png') });
  await p.close();
}

// -------- 场景 2：已登录 --------
{
  const user = { id: 1, username: 'A_weixiao', is_owner: true, avatar_url: '', email: 'a@b.com', emailPenaltyStage: 0 };
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await p.route('**/api/**', r => {
    const u = new URL(r.request().url()).pathname;
    if (u === '/api/account/bootstrap') return r.fulfill({ json: { user } });
    if (u === '/api/meta/roles') return r.fulfill({
      json: { roles: { activeUserIds: [1], activeUsernames: ['A_weixiao'], usernamesById: { 1: 'A_weixiao' }, idsByUsername: { A_weixiao: 1 }, avatars: {}, avatarsById: {}, owners: ['A_weixiao'], admins: [], formerOwners: [], ownersById: [1], adminsById: [], formerOwnersById: [] } },
    });
    if (u === '/api/messages') return r.fulfill({ json: { unread: 3, messages: [] } });
    return r.fulfill({ json: {} });
  });
  await p.goto('http://127.0.0.1:' + port + '/regions.html', { waitUntil: 'load' });
  await p.waitForTimeout(1200);

  const s = await p.evaluate(() => {
    const area = document.getElementById('accountArea');
    const link = area.querySelector('.acc-user');
    const badge = document.getElementById('accUnreadBadge');
    const av = area.querySelector('.acc-avatar');
    const r = area.getBoundingClientRect();
    return {
      html: area.innerHTML.replace(/\s+/g, ' ').slice(0, 260),
      profileHref: link ? link.getAttribute('href') : null,
      nameText: (area.querySelector('.acc-name') || {}).textContent,
      avatarTag: av ? av.tagName : null,
      avatarText: av ? av.textContent : null,
      avatarBg: av ? getComputedStyle(av).backgroundColor : null,
      badgeText: badge ? badge.textContent : null,
      badgeHidden: badge ? badge.hidden : null,
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      fwApi: {
        userLink: window.fw.userLink('A_weixiao'),
        userLinkNum: window.fw.userLink(1),
        displayName: window.fw.displayName('A_weixiao', 1),
        authorAlive: window.fw.authorIsAlive({ authorId: 1 }),
        liveUsername: window.fw.liveUsername(1, 'old'),
      },
    };
  });
  console.log('\n=== 已登录（站长，3 条未读）===');
  console.log(JSON.stringify(s, null, 1));
  await p.screenshot({ path: path.join(__dirname, '..', 'screenshots', 'account-logged-in.png') });
  await p.close();
}

// -------- 场景 3：未绑邮箱（stage 2）--------
{
  const user = { id: 2, username: 'someone', is_owner: false, avatar_url: '', email: '', emailPenaltyStage: 2 };
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await p.route('**/api/**', r => {
    const u = new URL(r.request().url()).pathname;
    if (u === '/api/account/bootstrap') return r.fulfill({ json: { user } });
    if (u === '/api/meta/roles') return r.fulfill({ json: { roles: { activeUserIds: [2], usernamesById: { 2: 'someone' }, idsByUsername: { someone: 2 } } } });
    if (u === '/api/messages') return r.fulfill({ json: { unread: 0 } });
    return r.fulfill({ json: {} });
  });
  await p.goto('http://127.0.0.1:' + port + '/regions.html', { waitUntil: 'load' });
  await p.waitForTimeout(1200);
  const s = await p.evaluate(() => {
    const b = document.getElementById('fwEmailBanner');
    if (!b) return { shown: false };
    // 横幅本身是 .innerHTML 里那个 position:fixed 的 div，
    // 不是外层 wrapper —— 外层没有尺寸，量它会得到 0×0。
    const bar = b.firstElementChild || b;
    const r = bar.getBoundingClientRect();
    return {
      shown: true,
      text: b.innerText.replace(/\s+/g, ' ').trim(),
      linkHref: b.querySelector('a') ? b.querySelector('a').getAttribute('href') : null,
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      bottomGap: Math.round(window.innerHeight - r.bottom),
    };
  });
  console.log('\n=== 未绑邮箱 stage 2 ===');
  console.log(JSON.stringify(s, null, 1));
  await p.screenshot({ path: path.join(__dirname, '..', 'screenshots', 'account-email-banner.png') });
  await p.close();
}

await browser.close();
server.close();
