// 统一搜索页 · 用户模式（含职员站管理操作）自检
//
// 原 admin/users.html 已并入统一搜索页。这个探针验证合并后没有丢功能：
//   · 在职员站选「用户」并搜到用户，显示 UID/身份与操作按钮
//   · 站长自己的行隐藏管理按钮
//   · 「设为信任」真的发 /api/moderation/set-trusted
//   · 搜不到时给出中文提示（不是静默空白）
//   · 搜用户走的是模糊匹配（原 admin 页是精确匹配）
//   · 接口失败有中文提示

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

// 让浏览器把 admin.facesworld.gn0.cc 解析到本机，这样页面里的
// location.hostname 真是 admin 子域 —— 管理操作按钮只在职员站出现。
// （不能用 addInitScript 覆盖 location.hostname，它是只读的。）
const browser = await chromium.launch({
  channel: 'msedge',
  args: ['--host-resolver-rules=MAP admin.facesworld.gn0.cc 127.0.0.1'],
});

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

// 职员站搜索页：模拟 admin 域名
async function openPage(opts) {
  const o = opts || {};
  calls.length = 0;
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });

  await p.route('**/api/**', r => {
    const req = r.request();
    const u = new URL(req.url()).pathname;
    if (u === '/api/account/bootstrap') return r.fulfill({ json: { user: { id: 1, username: 'A_weixiao', is_owner: true } } });
    if (u === '/api/meta/roles') return r.fulfill({ json: { roles: { activeUserIds: [1, 2, 3], usernamesById: { 1: 'A_weixiao' } } } });
    if (u === '/api/sites') {
      return r.fulfill({ json: { sites: [
        { prefix: 'main', displayName: '主站页面' },
        { prefix: 'sandbox', displayName: '沙盒站页面' },
        { prefix: 'download', displayName: '资源站页面' },
        { prefix: 'admin', displayName: '职员站页面' },
        { prefix: 'other', displayName: '其他站页面' },
      ] } });
    }
    if (u === '/api/profile/users-list') {
      if (o.fail) return r.fulfill({ status: 500, json: { error: 'boom' } });
      return r.fulfill({ json: { users: USERS } });
    }
    if (u === '/api/page') return r.fulfill({ json: { pages: [] } });
    if (u === '/api/moderation/set-trusted' || u === '/api/moderation/set-admin') {
      calls.push({ url: u, body: JSON.parse(req.postData() || '{}') });
      return r.fulfill({ json: { success: true } });
    }
    if (u === '/api/moderation/warn-list') return r.fulfill({ json: { warnings: [] } });
    return r.fulfill({ json: {} });
  });

  // 走 admin 子域访问：host-resolver-rules 已把它映射到 127.0.0.1
  await p.goto('http://admin.facesworld.gn0.cc:' + port + '/search.html', { waitUntil: 'load' });
  await p.waitForTimeout(1200);

  // 选范围：用户
  //
  // 原生 <select> 会被 core.js 的自定义下拉组件隐藏（hidden=""），
  // selectOption 会因元素不可见而失败 —— 直接改值再派发 change，
  // 与组件点击后的行为一致（tests/e2e/search-two-paths.mjs 同样处理）。
  await p.evaluate(() => {
    const sel = document.getElementById('typeSelect');
    sel.value = 'users';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await p.waitForTimeout(300);
  return { p, calls, dialogs: [] };
}

// ---- 1. 职员站选「用户」，搜到用户显示 UID 与操作 ----
{
  const { p } = await openPage();
  await p.fill('#keywordInput', 'helper');
  await p.press('#keywordInput', 'Enter');
  await p.waitForTimeout(700);

  const s = await p.evaluate(() => {
    const nameEl = document.querySelector('.usr-name');
    const ops = [...document.querySelectorAll('.usr-op')].map(x => x.textContent);
    return {
      name: nameEl ? nameEl.textContent.trim() : '',
      ops,
      count: document.querySelectorAll('.usr-card').length,
    };
  });
  console.log('\n=== 职员站搜索 helper ===');
  console.log(JSON.stringify(s, null, 1));
  check('显示用户 helper', s.name === 'helper', s.name);
  check('有用户结果', s.count >= 1, s.count + ' 条');
  check('职员站有管理操作按钮', s.ops.length > 0, s.ops.join(', '));
  await p.close();
}

// ---- 2. 站长自己：不出现「设为管理员 / 设为信任」按钮 ----
{
  const { p } = await openPage();
  await p.fill('#keywordInput', 'A_weixiao');
  await p.press('#keywordInput', 'Enter');
  await p.waitForTimeout(700);
  const ops = await p.evaluate(() =>
    [...document.querySelectorAll('.usr-op')].map(x => x.textContent),
  );
  check('站长自己的行没有管理按钮', !/设为管理员|设为信任/.test(ops.join(' ')), ops.join(', '));
  await p.close();
}

// ---- 3. 点「设为信任」真的发请求 ----
{
  const { p, calls } = await openPage();
  await p.fill('#keywordInput', 'newbie');
  await p.press('#keywordInput', 'Enter');
  await p.waitForTimeout(700);

  p.on('dialog', d => d.accept());
  await p.evaluate(() => { window.confirm = () => true; });
  await p.click('.usr-op[data-op="trust"]');
  await p.waitForTimeout(900);
  // 自定义确认框：若弹了，点确定
  const hasModal = await p.evaluate(() => !!document.querySelector('.ui-modal, .modal-overlay, .fw-modal-overlay'));
  if (hasModal) {
    await p.click('.ui-modal-btn.primary, .fw-modal-actions .fw-btn.primary, .modal-btn');
    await p.waitForTimeout(700);
  }

  const trustCall = calls.find(c => c.url === '/api/moderation/set-trusted');
  check('发出了 set-trusted 请求', !!trustCall, JSON.stringify(calls));
  check('传 targetId 与 trusted=true',
    trustCall && trustCall.body.targetId === 3 && trustCall.body.trusted === true,
    trustCall && JSON.stringify(trustCall.body));
  await p.close();
}

// ---- 4. 模糊匹配：输半截也能搜到（原 admin 页是精确匹配）----
{
  const { p } = await openPage();
  await p.fill('#keywordInput', 'newb');
  await p.press('#keywordInput', 'Enter');
  await p.waitForTimeout(700);
  const names = await p.evaluate(() =>
    [...document.querySelectorAll('.usr-name')].map(x => x.textContent.trim()),
  );
  check('输「newb」能搜到 newbie（模糊匹配）', names.indexOf('newbie') !== -1, names.join(', '));
  await p.close();
}

// ---- 5. 搜不到时给出提示 ----
{
  const { p } = await openPage();
  await p.fill('#keywordInput', 'nobody_at_all');
  await p.press('#keywordInput', 'Enter');
  await p.waitForTimeout(700);
  const text = await p.evaluate(() => (document.getElementById('results') || {}).innerText || '');
  check('搜不到时提示没有匹配的用户', text.indexOf('没有匹配的用户') !== -1, JSON.stringify(text.slice(0, 60)));
  await p.close();
}

// ---- 6. 接口 500 时不抛错、有中文提示 ----
{
  const { p } = await openPage({ fail: true });
  await p.fill('#keywordInput', 'helper');
  await p.press('#keywordInput', 'Enter');
  await p.waitForTimeout(900);
  const s = await p.evaluate(() => ({
    stats: (document.getElementById('stats') || {}).textContent || '',
    results: (document.getElementById('results') || {}).innerText || '',
  }));
  check('接口失败时页面有反馈（不是空白）',
    /失败|没有匹配|无法/.test(s.stats + s.results),
    JSON.stringify(s).slice(0, 80));
  await p.close();
}

await browser.close();
server.close();
console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
if (failures) process.exitCode = 1;
