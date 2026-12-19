// 统一搜索页的行为回归
//
// 覆盖决策文档 docs/decisions/2026-12-16-unified-search.md 里最要紧的几条：
//   · 下拉框 = 各站点页面 + 用户（来自 /api/sites，不硬编码）
//   · 默认选中当前站点的页面
//   · 回车/按钮才搜（输入不自动发请求）
//   · 空输入列出该站点全部页面（不是空白）
//   · 搜索页面时把 prefix 带进 /api/search（过滤在 SQL 里，不在前端）
//   · 选「用户」时前端过滤用户名，模糊匹配
//   · 空结果分两种状态：还没输入（列全部）／搜了没命中
//
// 用法：node tests/e2e/unified-search.mjs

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

const server = http.createServer((req, res) => {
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

const SITES = [
  { prefix: 'main', displayName: '主站页面' },
  { prefix: 'sandbox', displayName: '沙盒站页面' },
  { prefix: 'download', displayName: '资源站页面' },
  { prefix: 'admin', displayName: '职员站页面' },
  { prefix: 'other', displayName: '其他站页面' },
];

const PAGES = [
  { path: '/regions.html', title: '区域', tags: ['区域'] },
  { path: '/entities.html', title: '生物', tags: ['生物'] },
  { path: '/sandbox/index.html', title: '沙盒站', tags: ['管理'] },
  { path: '/admin/index.html', title: '仪表盘', tags: [] },
];

const USERS = [
  { id: 1, username: 'A_weixiao', is_owner: true, is_admin: false, trusted: false },
  { id: 2, username: 'helper', is_owner: false, is_admin: true, trusted: true },
  { id: 3, username: 'newbie', is_owner: false, is_admin: false, trusted: false },
];

const searchCalls = [];

async function openPage(opts) {
  const o = opts || {};
  searchCalls.length = 0;
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  p.on('pageerror', e => errors.push(String(e.message).slice(0, 120)));

  await p.route('**/api/**', r => {
    const u = new URL(r.request().url());
    const pathname = u.pathname;
    if (pathname === '/api/account/bootstrap') return r.fulfill({ json: { user: null } });
    if (pathname === '/api/meta/roles') return r.fulfill({ json: { roles: { activeUserIds: [], usernamesById: {} } } });
    if (pathname === '/api/sites') return r.fulfill({ json: { sites: SITES } });
    if (pathname === '/api/page') return r.fulfill({ json: { pages: PAGES } });
    if (pathname === '/api/profile/users-list') return r.fulfill({ json: { users: USERS } });
    if (pathname === '/api/search') {
      searchCalls.push(u.search);
      const q = (u.searchParams.get('q') || '').toLowerCase();
      const prefix = u.searchParams.get('prefix') || '';
      const results = PAGES.filter(x => x.title.toLowerCase().includes(q))
        .filter(x => {
          if (!prefix || prefix === 'main') {
            return !/^\/(sandbox|admin|drafts|download|other)\//.test(x.path);
          }
          return x.path.startsWith('/' + prefix + '/');
        });
      return r.fulfill({ json: { mode: 'title', results } });
    }
    return r.fulfill({ json: {} });
  });

  await p.goto('http://127.0.0.1:' + port + '/search.html', { waitUntil: 'load' });
  await p.waitForTimeout(1200);
  return { p, errors };
}

// ---- 1. 下拉框来自 /api/sites，外加「用户」 ----
{
  const { p, errors } = await openPage();
  check('初始加载无脚本错误', errors.length === 0, errors.slice(0, 2).join(' | '));

  const opts = await p.evaluate(() =>
    [...document.querySelectorAll('#typeSelect option')].map(o => ({ value: o.value, label: o.textContent })),
  );
  const labels = opts.map(o => o.label);
  check('下拉框含 5 个站点页面选项', opts.filter(o => o.value.startsWith('page:')).length === 5, labels.join(', '));
  check('下拉框最后一项是用户', opts.length === 6 && opts[opts.length - 1].value === 'users', JSON.stringify(opts[opts.length - 1]));
  check('下拉框选项来自 /api/sites 的名称', labels.includes('沙盒站页面') && labels.includes('职员站页面'), labels.join(', '));

  const val = await p.evaluate(() => document.getElementById('typeSelect').value);
  check('默认选中当前站点的页面（主站）', val === 'page:main', val);

  // 空输入应当列出该站点全部页面（主站 2 条）
  const items = await p.evaluate(() => [...document.querySelectorAll('.result-item .title')].map(x => x.textContent));
  check('空输入列出主站全部页面', items.length === 2 && items.includes('区域') && items.includes('生物'), items.join(', '));
  await p.close();
}

// ---- 2. 输入不自动搜，回车才发请求 ----
{
  const { p } = await openPage();
  const before = searchCalls.length;
  await p.fill('#keywordInput', '区域');
  await p.waitForTimeout(900);
  check('输入关键词不自动发搜索请求', searchCalls.length === before, searchCalls.length + ' 次');

  await p.press('#keywordInput', 'Enter');
  await p.waitForTimeout(700);
  check('回车后发出 /api/search 请求', searchCalls.length > before, searchCalls.join(' | '));
  const last = searchCalls[searchCalls.length - 1] || '';
  check('请求带上了 prefix=main', /[?&]prefix=main/.test(last), last);
  await p.close();
}

// ---- 3. 切到「沙盒站页面」搜，prefix 变成 sandbox ----
{
  const { p } = await openPage();
  await p.evaluate(() => {
    const sel = document.getElementById('typeSelect');
    sel.value = 'page:sandbox';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await p.waitForTimeout(400);
  const items = await p.evaluate(() => [...document.querySelectorAll('.result-item .title')].map(x => x.textContent));
  check('切到沙盒站页面后列出沙盒页面', items.length === 1 && items[0] === '沙盒站', items.join(', '));

  await p.fill('#keywordInput', '沙盒');
  await p.press('#keywordInput', 'Enter');
  await p.waitForTimeout(700);
  const last = searchCalls[searchCalls.length - 1] || '';
  check('搜索时 prefix=sandbox 下推到后端', /[?&]prefix=sandbox/.test(last), last);
  await p.close();
}

// ---- 4. 「用户」：前端过滤，模糊匹配，不请求 /api/search ----
{
  const { p } = await openPage();
  await p.evaluate(() => {
    const sel = document.getElementById('typeSelect');
    sel.value = 'users';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await p.waitForTimeout(400);
  const all = await p.evaluate(() => [...document.querySelectorAll('.usr-name')].map(x => x.textContent.trim()));
  check('选用户后空输入列出全部用户', all.length === 3, all.join(', '));

  const callsBefore = searchCalls.length;
  await p.fill('#keywordInput', 'newb');
  await p.press('#keywordInput', 'Enter');
  await p.waitForTimeout(600);
  const names = await p.evaluate(() => [...document.querySelectorAll('.usr-name')].map(x => x.textContent.trim()));
  check('用户搜索是模糊匹配（newb -> newbie）', names.length === 1 && names[0] === 'newbie', names.join(', '));
  check('用户搜索不打 /api/search', searchCalls.length === callsBefore, searchCalls.length + ' 次');
  await p.close();
}

// ---- 5. 搜不到时给「没有匹配」而不是空白 ----
{
  const { p } = await openPage();
  await p.fill('#keywordInput', 'zzz_no_such_page');
  await p.press('#keywordInput', 'Enter');
  await p.waitForTimeout(700);
  const text = await p.evaluate(() => (document.getElementById('results') || {}).innerText || '');
  check('搜不到时提示没有匹配的页面', text.indexOf('没有匹配的页面') !== -1, JSON.stringify(text.slice(0, 50)));
  await p.close();
}

// ---- 6. 重置按钮回到空输入（列出全部） ----
{
  const { p } = await openPage();
  await p.fill('#keywordInput', '区域');
  await p.press('#keywordInput', 'Enter');
  await p.waitForTimeout(600);
  await p.click('#resetBtn');
  await p.waitForTimeout(400);
  const val = await p.evaluate(() => document.getElementById('keywordInput').value);
  const items = await p.evaluate(() => [...document.querySelectorAll('.result-item .title')].map(x => x.textContent));
  check('重置清空关键词', val === '');
  check('重置后重新列出全部页面', items.length === 2, items.join(', '));
  await p.close();
}

await browser.close();
server.close();
console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
if (failures) process.exitCode = 1;
