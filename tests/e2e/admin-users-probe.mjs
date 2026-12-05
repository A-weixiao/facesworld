// admin/users.html 功能自检
//
// 修的那串问题逐个验：信任按钮能点、搜索有反馈、错误有中文提示。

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

const USERS = [
  { id: 1, username: 'A_weixiao', is_owner: true, is_admin: false, trusted: false },
  { id: 2, username: 'helper', is_owner: false, is_admin: true, trusted: true },
  { id: 3, username: 'newbie', is_owner: false, is_admin: false, trusted: false },
];

const calls = [];

async function openPage(opts) {
  const o = opts || {};
  calls.length = 0;
  const dialogs = [];
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });

  await p.route('**/api/**', r => {
    const req = r.request();
    const u = new URL(req.url()).pathname;
    if (u === '/api/account/bootstrap') return r.fulfill({ json: { user: { id: 1, username: 'A_weixiao', is_owner: true } } });
    if (u === '/api/meta/roles') return r.fulfill({ json: { roles: { activeUserIds: [1, 2, 3], usernamesById: { 1: 'A_weixiao' } } } });
    if (u === '/api/profile/users-list') {
      if (o.fail) return r.fulfill({ status: 500, json: { error: 'boom' } });
      return r.fulfill({ json: { users: USERS } });
    }
    if (u === '/api/moderation/set-trusted' || u === '/api/moderation/set-admin') {
      calls.push({ url: u, body: JSON.parse(req.postData() || '{}') });
      return r.fulfill({ json: { success: true } });
    }
    if (u === '/api/moderation/warn-list') return r.fulfill({ json: { warnings: [] } });
    return r.fulfill({ json: {} });
  });

  await p.goto('http://127.0.0.1:' + port + '/admin/users.html', { waitUntil: 'load' });
  await p.waitForTimeout(1200);
  return { p, calls, dialogs };
}

// ---- 1. 搜索到用户，检查资料渲染 ----
{
  const { p } = await openPage();
  await p.fill('#usrSearch', 'helper');
  await p.click('#usrSearchBtn');
  await p.waitForTimeout(700);

  const s = await p.evaluate(() => {
    const box = document.getElementById('usrResult');
    return {
      visible: box.style.display !== 'none',
      profile: document.getElementById('usrProfile').innerText.replace(/\s+/g, ' ').trim(),
      adminBtn: document.getElementById('btnToggleAdmin').textContent,
      trustBtn: document.getElementById('btnToggleTrust').textContent,
      adminHidden: document.getElementById('btnToggleAdmin').hidden,
      trustHidden: document.getElementById('btnToggleTrust').hidden,
    };
  });
  console.log('=== 搜索 helper（管理员 + 已信任）===');
  console.log(JSON.stringify(s, null, 1));
  check('结果区显示', s.visible);
  check('显示用户名与 UID', s.profile.indexOf('helper') !== -1 && s.profile.indexOf('UID: 2') !== -1, s.profile);
  check('身份显示管理员', s.profile.indexOf('管理员') !== -1, s.profile);
  check('管理员按钮变「取消管理员」', s.adminBtn === '取消管理员', s.adminBtn);
  check('信任按钮变「取消信任」（回显正确）', s.trustBtn === '取消信任', s.trustBtn);
  await p.close();
}

// ---- 2. 站长自身：按钮应隐藏 ----
{
  const { p } = await openPage();
  await p.fill('#usrSearch', 'A_weixiao');
  await p.click('#usrSearchBtn');
  await p.waitForTimeout(700);
  const s = await p.evaluate(() => ({
    adminHidden: document.getElementById('btnToggleAdmin').hidden,
    trustHidden: document.getElementById('btnToggleTrust').hidden,
  }));
  check('搜站长时隐藏管理员按钮', s.adminHidden === true);
  check('搜站长时隐藏信任按钮', s.trustHidden === true);
  await p.close();
}

// ---- 3. 点「设为信任」真的发请求 ----
{
  const { p, calls } = await openPage();
  await p.fill('#usrSearch', 'newbie');
  await p.click('#usrSearchBtn');
  await p.waitForTimeout(700);

  // 拦截 confirm，点确定
  p.on('dialog', d => d.accept());
  await p.evaluate(() => {
    // fw.ui.confirm 是自定义弹窗，直接点它的确定按钮
    window.__origConfirm = window.confirm;
    window.confirm = () => true;
  });
  await p.click('#btnToggleTrust');
  await p.waitForTimeout(600);
  // 若弹出自定义确认框，点确定
  const hasModal = await p.evaluate(() => !!document.querySelector('.ui-modal, .modal-overlay, .fw-modal-overlay'));
  if (hasModal) {
    await p.click('.ui-modal-btn.primary, .fw-modal-actions .fw-btn.primary, .modal-btn');
    await p.waitForTimeout(700);
  }

  console.log('\n=== 点「设为信任」===');
  console.log('  请求: ' + JSON.stringify(calls));
  const trustCall = calls.find(c => c.url === '/api/moderation/set-trusted');
  check('发出了 set-trusted 请求', !!trustCall, JSON.stringify(calls));
  check('传 targetId 与 trusted=true',
    trustCall && trustCall.body.targetId === 3 && trustCall.body.trusted === true,
    trustCall && JSON.stringify(trustCall.body));
  await p.close();
}

// ---- 4. 搜不到时给提示（不是静默空白）----
{
  const { p } = await openPage();
  await p.fill('#usrSearch', 'nobody');
  await p.click('#usrSearchBtn');
  await p.waitForTimeout(700);
  const modal = await p.evaluate(() => {
    const m = document.querySelector('.ui-modal, .modal-overlay, .fw-modal-overlay');
    return m ? m.innerText.replace(/\s+/g, ' ').trim() : '';
  });
  check('搜不到时弹出提示', modal.indexOf('未找到用户') !== -1, JSON.stringify(modal.slice(0, 60)));
  await p.close();
}

// ---- 5. 接口 500 时中文错误 ----
{
  const { p } = await openPage({ fail: true });
  await p.fill('#usrSearch', 'helper');
  await p.click('#usrSearchBtn');
  await p.waitForTimeout(900);
  const modal = await p.evaluate(() => {
    const m = document.querySelector('.ui-modal, .modal-overlay, .fw-modal-overlay');
    return m ? m.innerText.replace(/\s+/g, ' ').trim() : '';
  });
  check('接口失败给出中文提示', modal.indexOf('搜索失败') !== -1, JSON.stringify(modal.slice(0, 70)));
  check('提示里没有裸露的英文 Failed to fetch', modal.indexOf('Failed to fetch') === -1, modal.slice(0, 70));
  await p.close();
}

// ---- 6. 回车可搜索 ----
{
  const { p } = await openPage();
  await p.fill('#usrSearch', 'helper');
  await p.press('#usrSearch', 'Enter');
  await p.waitForTimeout(800);
  const visible = await p.evaluate(() => document.getElementById('usrResult').style.display !== 'none');
  check('按回车能搜索', visible === true);
  await p.close();
}

await browser.close();
server.close();
console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
if (failures) process.exitCode = 1;
