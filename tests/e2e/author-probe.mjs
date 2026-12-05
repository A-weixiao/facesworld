// author.js 功能自检
//
// 覆盖：作者块渲染、原作者/共同创作者标签、已注销、外部协作者、
//       添加/移除、以及"非原作者看不到管理按钮"的权限边界。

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

// 造一个页面：作者=1，共同创作者=2 与一个外部协作者
const RECORD = {
  path: '/regions.html',
  title: '区域',
  author: 'A_weixiao',
  authorId: 1,
  coAuthors: [
    { name: 'helper', id: 2, label: '协助者' },
    { name: 'outsider', external: true, label: '外站作者', avatar: '', links: [
      { platform: '个人站', url: 'https://example.com/u' },
      { platform: 'GitHub', url: 'https://github.com/u' },
    ] },
  ],
};
const ROLES = {
  activeUserIds: [1, 2],
  activeUsernames: ['A_weixiao', 'helper'],
  usernamesById: { 1: 'A_weixiao', 2: 'helper' },
  idsByUsername: { A_weixiao: 1, helper: 2 },
  avatars: {}, avatarsById: {},
  owners: ['A_weixiao'], admins: [], formerOwners: [],
  ownersById: [1], adminsById: [], formerOwnersById: [],
};

async function openPage(opts) {
  const o = opts || {};
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await p.route('**/api/**', r => {
    const u = new URL(r.request().url()).pathname;
    if (u === '/api/account/bootstrap') return r.fulfill({ json: { user: o.user || null } });
    if (u === '/api/meta/roles') return r.fulfill({ json: { roles: o.roles === null ? null : ROLES } });
    // 页面索引：page-actions.js 用 /api/page?path=... 取单页记录，
    // 返回体形如 { page: {...} }（不是数组 —— 数组会让按钮停在"未收录"状态）
    if (u === '/api/page') {
      if (o.pages === null) return r.fulfill({ json: {} });
      return r.fulfill({ json: { page: o.pages !== undefined ? o.pages : RECORD } });
    }
    if (u === '/api/draft') return r.fulfill({ json: [] });
    if (u === '/api/page/content') {
      return r.fulfill({ json: { path: '/regions.html', content: '<html><body></body></html>', style: '', editable: '', hasStyleBoundary: true, hasEditBoundary: true } });
    }
    if (u === '/api/page/coauthor') return r.fulfill({ json: o.coauthorResp || { success: true, username: 'helper', label: '协助者' } });
    return r.fulfill({ json: {} });
  });
  await p.goto('http://127.0.0.1:' + port + '/regions.html', { waitUntil: 'load' });
  await p.waitForTimeout(1400);
  return p;
}

// ---- 1. 站长视角（原作者）----
{
  const p = await openPage({ user: { id: 1, username: 'A_weixiao', is_owner: true } });
  await p.click('#paAuthor');
  await p.waitForTimeout(600);

  const s = await p.evaluate(() => {
    const block = document.getElementById('paAuthorBlock');
    const items = Array.from(block.querySelectorAll('.page-author-item'));
    return {
      header: (block.querySelector('.page-author-header span') || {}).textContent,
      count: items.length,
      names: items.map(i => (i.querySelector('.page-author-name') || {}).textContent),
      badges: items.map(i => (i.querySelector('.page-author-badge') || {}).textContent),
      classes: items.map(i => i.className),
      hasAddBtn: !!document.getElementById('paAddCoauthor'),
      hasRemoveToggle: !!document.getElementById('paRemoveToggle'),
      removeToggleText: (document.getElementById('paRemoveToggle') || {}).textContent,
      removeBtns: block.querySelectorAll('.page-author-remove').length,
    };
  });
  console.log('=== 站长（原作者）视角 ===');
  console.log(JSON.stringify(s, null, 1));
  check('作者块标题「本页作者」', s.header === '本页作者', s.header);
  check('三个作者条目', s.count === 3, s.count + ' 条');
  check('原作者标签', s.badges[0] === '原作者', s.badges[0]);
  check('共同创作者用自定义标签', s.badges[1] === '协助者', s.badges[1]);
  check('外部协作者标签', s.badges[2] === '外站作者', s.badges[2]);
  check('外部协作者有 is-external 类', s.classes[2].indexOf('is-external') !== -1, s.classes[2]);
  check('原作者能看到「添加」按钮', s.hasAddBtn);
  check('有共同创作者时出现「删除共同创作者」', s.hasRemoveToggle && s.removeToggleText === '删除共同创作者');
  check('只有共同创作者有移除按钮（原作者没有）', s.removeBtns === 1, s.removeBtns + ' 个');

  // 点「删除共同创作者」进入移除模式
  await p.click('#paRemoveToggle');
  await p.waitForTimeout(300);
  const rm = await p.evaluate(() => ({
    toggleText: document.getElementById('paRemoveToggle').textContent,
    addHidden: document.getElementById('paAddCoauthor').hidden,
    listMode: document.querySelector('.page-author-list').className,
  }));
  check('进入移除模式：按钮变「完成」', rm.toggleText === '完成', rm.toggleText);
  check('移除模式下隐藏「添加」', rm.addHidden === true);
  check('列表加上 remove-mode 类', rm.listMode.indexOf('remove-mode') !== -1, rm.listMode);

  // 外部协作者弹窗
  await p.click('#paRemoveToggle'); // 退出移除模式
  await p.waitForTimeout(200);
  const extBtn = await p.$('.page-author-inner-btn');
  if (extBtn) {
    await extBtn.click();
    await p.waitForTimeout(400);
    const ext = await p.evaluate(() => {
      const m = document.getElementById('paExternalModal');
      if (!m) return { shown: false };
      return {
        shown: m.classList.contains('show'),
        name: (m.querySelector('.ext-name') || {}).textContent,
        label: (m.querySelector('.ext-label') || {}).textContent,
        links: Array.from(m.querySelectorAll('.ext-link')).map(a => a.textContent.replace('↗', '').trim()),
        hrefs: Array.from(m.querySelectorAll('.ext-link')).map(a => a.getAttribute('href')),
        target: Array.from(m.querySelectorAll('.ext-link')).every(a => a.target === '_blank'),
        rel: Array.from(m.querySelectorAll('.ext-link')).every(a => a.rel.indexOf('noopener') !== -1),
      };
    });
    console.log('--- 外部协作者弹窗 ---');
    console.log(JSON.stringify(ext, null, 1));
    check('外部弹窗打开', ext.shown);
    check('弹窗显示名字', ext.name === 'outsider', ext.name);
    check('弹窗显示两个链接', ext.links.length === 2, ext.links.join(' / '));
    check('外链带 target=_blank', ext.target);
    check('外链带 rel=noopener', ext.rel);

    // Esc 关闭
    await p.keyboard.press('Escape');
    await p.waitForTimeout(400);
    check('Esc 关闭外部弹窗', await p.evaluate(() => !document.getElementById('paExternalModal')));
  } else {
    check('外部协作者按钮存在', false);
  }

  await p.close();
}

// ---- 2. 非作者视角 ----
{
  const p = await openPage({ user: { id: 99, username: 'stranger' } });
  await p.click('#paAuthor');
  await p.waitForTimeout(600);
  const s = await p.evaluate(() => ({
    hasAddBtn: !!document.getElementById('paAddCoauthor'),
    hasRemoveToggle: !!document.getElementById('paRemoveToggle'),
    count: document.querySelectorAll('.page-author-item').length,
  }));
  console.log('\n=== 非作者（普通访客）视角 ===');
  console.log(JSON.stringify(s, null, 1));
  check('非作者看不到「添加」', s.hasAddBtn === false);
  check('非作者看不到「删除共同创作者」', s.hasRemoveToggle === false);
  check('非作者仍能看到作者列表', s.count === 3, s.count + ' 条');
  await p.close();
}

// ---- 3. 未登录 ----
{
  const p = await openPage({ user: null });
  await p.click('#paAuthor');
  await p.waitForTimeout(600);
  const s = await p.evaluate(() => ({
    count: document.querySelectorAll('.page-author-item').length,
    hasAddBtn: !!document.getElementById('paAddCoauthor'),
  }));
  console.log('\n=== 未登录视角 ===');
  console.log(JSON.stringify(s, null, 1));
  check('未登录能看到作者列表', s.count === 3, s.count + ' 条');
  check('未登录看不到「添加」', s.hasAddBtn === false);
  await p.close();
}

await browser.close();
server.close();
console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
if (failures) process.exitCode = 1;
