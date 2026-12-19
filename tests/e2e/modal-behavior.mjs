// 弹窗行为回归：含输入框的弹窗打开时不自动聚焦输入框（也不全选文字），
// 点空白遮罩不关闭；不代表取消按钮 / Esc 失效。
//
// 规则来源：用户明确要求
//   · 打开弹窗时不自动把光标放进第一个输入框，也不全选已有文字
//   · 有输入框的弹窗点击空白区域不关闭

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
  return r.fulfill({ json: {} });
});
await p.route('https://challenges.cloudflare.com/**', r =>
  r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));

await p.goto('http://127.0.0.1:' + port + '/regions.html', { waitUntil: 'load' });
await p.waitForFunction('window.fw && typeof window.fw.openAuth === "function"', { timeout: 20000 });

let fails = 0;
function check(name, ok, detail) {
  if (!ok) fails++;
  console.log((ok ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

// ---------- 1. 登录/注册弹窗：打开时不自动聚焦 ----------
for (const mode of ['login', 'register', 'email-login']) {
  await p.evaluate(() => { const m = document.getElementById('authModal'); if (m) m.hidden = true; });
  await p.evaluate((mode) => window.fw.openAuth(mode), mode);
  await p.waitForTimeout(300);
  const info = await p.evaluate(() => {
    const ae = document.activeElement;
    return {
      hidden: document.getElementById('authModal').hidden,
      activeId: ae && ae.id,
      activeTag: ae && ae.tagName,
    };
  });
  check('auth(' + mode + ') 打开后不聚焦输入框',
    info.hidden === false && info.activeId !== 'authUsername' && info.activeId !== 'authEmail',
    'active=' + info.activeId + '/' + info.activeTag);

  // 点空白遮罩不关闭
  const box = await p.locator('#authModal .auth-box').boundingBox();
  await p.mouse.click(5, 5);
  await p.waitForTimeout(150);
  const afterBackdrop = await p.evaluate(() => document.getElementById('authModal').hidden);
  check('auth(' + mode + ') 点空白遮罩不关闭', afterBackdrop === false);

  // 取消按钮仍能关闭
  await p.click('#authCancel');
  await p.waitForTimeout(150);
  const afterCancel = await p.evaluate(() => document.getElementById('authModal').hidden);
  check('auth(' + mode + ') 取消按钮仍可关闭', afterCancel === true);
}

// ---------- 2. 登录弹窗 Esc 仍能关闭 ----------
await p.evaluate(() => window.fw.openAuth('login'));
await p.waitForTimeout(300);
await p.keyboard.press('Escape');
await p.waitForTimeout(150);
check('auth 弹窗 Esc 仍可关闭', await p.evaluate(() => document.getElementById('authModal').hidden));

// ---------- 3. fw.ui.prompt：全选文字与否 + 遮罩 ----------
const promptInfo = await p.evaluate(async () => {
  const pr = window.fw.ui.prompt('请输入名字：', { defaultValue: '张三' });
  await new Promise(r => setTimeout(r, 250));
  const overlay = document.querySelector('.ui-modal');
  const inp = overlay && overlay.querySelector('.ui-modal-input');
  const active = document.activeElement === inp;
  const selStart = inp ? inp.selectionStart : -1;
  const selEnd = inp ? inp.selectionEnd : -1;
  // 模拟点空白遮罩（overlay 本身）
  const box = overlay && overlay.getBoundingClientRect();
  if (overlay) {
    overlay.dispatchEvent(new MouseEvent('click', { bubbles: true, target: overlay }));
  }
  await new Promise(r => setTimeout(r, 300));
  const stillOpen = !!document.querySelector('.ui-modal');
  // 取消关闭
  const cancelBtn = overlay && overlay.querySelector('.ui-modal-btn');
  if (cancelBtn) cancelBtn.click();
  const value = await pr;
  return { active, selStart, selEnd, stillOpen, value, hasInput: !!inp };
});
check('prompt 输入框存在', promptInfo.hasInput === true);
check('prompt 打开时不自动聚焦输入框', promptInfo.active === false, 'active=' + promptInfo.active);
check('prompt 打开时不自动全选文字', !(promptInfo.selStart === 0 && promptInfo.selEnd > 0),
  'sel=[' + promptInfo.selStart + ',' + promptInfo.selEnd + ']');
check('prompt 点空白遮罩不关闭', promptInfo.stillOpen === true);
check('prompt 取消仍关闭并返回 null', promptInfo.value === null, 'value=' + JSON.stringify(promptInfo.value));

console.log(fails ? '\n失败 ' + fails + ' 项' : '\n全部通过');
await browser.close();
server.close();
process.exit(fails ? 1 : 0);
