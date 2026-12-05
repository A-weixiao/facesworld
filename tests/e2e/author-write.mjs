// author.js：添加 / 移除共同创作者的完整链路
//
// 上一轮只验了渲染与权限，没验真实提交。这里把两个写操作跑通。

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

const RECORD = {
  path: '/regions.html', title: '区域', author: 'A_weixiao', authorId: 1,
  coAuthors: [{ name: 'helper', id: 2, label: '协助者' }],
};
const ROLES = {
  activeUserIds: [1, 2, 3], activeUsernames: ['A_weixiao', 'helper', 'newbie'],
  usernamesById: { 1: 'A_weixiao', 2: 'helper', 3: 'newbie' },
  idsByUsername: { A_weixiao: 1, helper: 2, newbie: 3 },
  avatars: {}, avatarsById: {}, owners: ['A_weixiao'], admins: [], formerOwners: [],
  ownersById: [1], adminsById: [], formerOwnersById: [],
};

/** 记录每次 /api/page/coauthor 的请求体，供断言。 */
const calls = [];

async function openPage(opts) {
  const o = opts || {};
  calls.length = 0;
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await p.route('**/api/**', r => {
    const req = r.request();
    const u = new URL(req.url()).pathname;
    if (u === '/api/account/bootstrap') return r.fulfill({ json: { user: o.user || null } });
    if (u === '/api/meta/roles') return r.fulfill({ json: { roles: ROLES } });
    if (u === '/api/page') return r.fulfill({ json: { page: o.record || RECORD } });
    if (u === '/api/draft') return r.fulfill({ json: [] });
    if (u === '/api/page/coauthor') {
      calls.push(JSON.parse(req.postData() || '{}'));
      return r.fulfill({ json: o.coauthorResp || { success: true, username: 'newbie', label: '新人' } });
    }
    return r.fulfill({ json: {} });
  });
  await p.goto('http://127.0.0.1:' + port + '/regions.html', { waitUntil: 'load' });
  await p.waitForTimeout(1400);
  await p.click('#paAuthor');
  await p.waitForTimeout(500);
  return p;
}

// ---- 移除共同创作者 ----
{
  const p = await openPage({ user: { id: 1, username: 'A_weixiao', is_owner: true } });
  await p.click('#paRemoveToggle');
  await p.waitForTimeout(300);
  await p.click('.page-author-remove');
  await p.waitForTimeout(600);

  console.log('=== 移除共同创作者 ===');
  console.log('  请求体: ' + JSON.stringify(calls[0]));
  check('发出了 remove 请求', calls.length === 1 && calls[0].action === 'remove', JSON.stringify(calls[0]));
  check('带 path', calls[0] && calls[0].path === '/regions.html', calls[0] && calls[0].path);
  check('带 name 与 userId', calls[0] && calls[0].name === 'helper' && calls[0].userId === 2,
    calls[0] && calls[0].name + '/' + calls[0].userId);
  await p.close();
}

// ---- 添加共同创作者：用户名 ----
{
  const p = await openPage({ user: { id: 1, username: 'A_weixiao', is_owner: true } });
  await p.click('#paAddCoauthor');
  await p.waitForTimeout(400);
  const modalOpen = await p.evaluate(() => !document.getElementById('paCoauthorModal').hidden);
  check('点「+」打开添加弹窗', modalOpen);

  await p.fill('#paCoauthorInput', 'newbie');
  await p.fill('#paCoauthorLabel', '新人');
  await p.click('#paCoauthorSubmit');
  await p.waitForTimeout(600);

  console.log('\n=== 添加共同创作者（用户名）===');
  console.log('  请求体: ' + JSON.stringify(calls[0]));
  check('发出了 add 请求', calls[0] && calls[0].action === 'add');
  check('传 username 而非 userId', calls[0] && calls[0].username === 'newbie' && !calls[0].userId);
  check('传了标签', calls[0] && calls[0].label === '新人', calls[0] && calls[0].label);
  const closed = await p.evaluate(() => document.getElementById('paCoauthorModal').hidden);
  check('成功后关闭弹窗', closed === true);
  await p.close();
}

// ---- 添加共同创作者：用户 ID ----
{
  const p = await openPage({ user: { id: 1, username: 'A_weixiao', is_owner: true } });
  await p.click('#paAddCoauthor');
  await p.waitForTimeout(400);
  await p.fill('#paCoauthorInput', '3');
  await p.fill('#paCoauthorLabel', '新人');
  await p.click('#paCoauthorSubmit');
  await p.waitForTimeout(600);
  console.log('\n=== 添加共同创作者（纯数字 → userId）===');
  console.log('  请求体: ' + JSON.stringify(calls[0]));
  check('纯数字按 userId 传', calls[0] && calls[0].userId === 3 && !calls[0].username,
    JSON.stringify(calls[0]));
  await p.close();
}

// ---- 校验：输入为空 / 标签长度 ----
{
  const p = await openPage({ user: { id: 1, username: 'A_weixiao', is_owner: true } });
  await p.click('#paAddCoauthor');
  await p.waitForTimeout(400);

  await p.click('#paCoauthorSubmit');
  await p.waitForTimeout(200);
  const empty = await p.evaluate(() => document.getElementById('paCoauthorError').textContent);
  check('空输入报错', empty === '请输入用户名或用户 ID', JSON.stringify(empty));

  await p.fill('#paCoauthorInput', 'newbie');
  await p.fill('#paCoauthorLabel', '一');
  await p.click('#paCoauthorSubmit');
  await p.waitForTimeout(200);
  const short = await p.evaluate(() => document.getElementById('paCoauthorError').textContent);
  check('标签过短报错', short === '标签长度为 2-5 个字', JSON.stringify(short));

  await p.fill('#paCoauthorLabel', '一二三四五六');
  await p.click('#paCoauthorSubmit');
  await p.waitForTimeout(200);
  const long = await p.evaluate(() => document.getElementById('paCoauthorError').textContent);
  check('标签过长报错', long === '标签长度为 2-5 个字', JSON.stringify(long));

  check('校验失败时未发请求', calls.length === 0, calls.length + ' 次');
  await p.close();
}

// ---- 标签留空时应当允许（后端用默认值）----
{
  const p = await openPage({ user: { id: 1, username: 'A_weixiao', is_owner: true } });
  await p.click('#paAddCoauthor');
  await p.waitForTimeout(400);
  await p.fill('#paCoauthorInput', 'newbie');
  // 标签留空
  await p.click('#paCoauthorSubmit');
  await p.waitForTimeout(600);
  check('标签留空可以用默认值', calls.length === 1 && !calls[0].label, JSON.stringify(calls[0]));
  await p.close();
}

// ---- 服务端报错时回显 ----
{
  const p = await openPage({
    user: { id: 1, username: 'A_weixiao', is_owner: true },
    coauthorResp: { error: '该用户已经是共同创作者' },
  });
  await p.click('#paAddCoauthor');
  await p.waitForTimeout(400);
  await p.fill('#paCoauthorInput', 'helper');
  await p.fill('#paCoauthorLabel', '协助者');
  await p.click('#paCoauthorSubmit');
  await p.waitForTimeout(600);
  const err = await p.evaluate(() => document.getElementById('paCoauthorError').textContent);
  check('服务端错误显示在弹窗里', err === '该用户已经是共同创作者', JSON.stringify(err));
  const stillOpen = await p.evaluate(() => !document.getElementById('paCoauthorModal').hidden);
  check('出错时不关闭弹窗', stillOpen === true);
  const btnOk = await p.evaluate(() => !document.getElementById('paCoauthorSubmit').disabled);
  check('出错后按钮恢复可用', btnOk === true);
  await p.close();
}

await browser.close();
server.close();
console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
if (failures) process.exitCode = 1;
