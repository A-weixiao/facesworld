// 本轮修的三处前端问题的回归
//
//   1. download-info：同一接口只请求一次
//   2. 板式编辑面板：只出「样式」一个区段，写的是 CSS
//   3. list-page：子项选择不再依赖 :scope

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

// ---- 1. download-info 只请求一次 ----
{
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const infoCalls = [];

  await p.route('**/api/**', r => {
    const u = new URL(r.request().url()).pathname;
    if (u === '/api/account/bootstrap') return r.fulfill({ json: { user: null } });
    if (u === '/api/meta/roles') return r.fulfill({ json: { roles: null } });
    if (u === '/api/downloads/active') return r.fulfill({ json: { plugins: [] } });
    if (u === '/api/downloads/info') {
      infoCalls.push(r.request().url());
      return r.fulfill({
        json: {
          record: {
            id: 7, name: '测试资源', version: 'v1.0.0', plugin_type: 'external',
            main_file_url: '/x.zip', download_count: 5, dependencies: [],
          },
        },
      });
    }
    return r.fulfill({ json: {} });
  });

  await p.goto('http://127.0.0.1:' + port + '/download/info.html?id=7', { waitUntil: 'load' });
  await p.waitForTimeout(1500);

  console.log('=== download-info ===');
  console.log('  /api/downloads/info 调用次数: ' + infoCalls.length);

  const rendered = await p.evaluate(() => {
    const el = document.getElementById('dlContent');
    return el ? el.innerText.slice(0, 80).replace(/\s+/g, ' ') : '';
  });
  console.log('  渲染内容: ' + JSON.stringify(rendered));

  check('详情接口只请求一次', infoCalls.length === 1, infoCalls.length + ' 次');
  check('页面仍然渲染出内容', rendered.indexOf('测试资源') !== -1, rendered);

  await p.close();
}

// ---- 2. 板式编辑面板：只有「样式」，改的是 CSS ----
//
// 板式原先有一份独立编辑器（js/theme-editor.js）挂在 drafts/xxx.css.html
// 预览页上，那里出过一个 h1/pre 标签错配的 bug。预览页与那份编辑器都已
// 删除，板式改走 page-actions 的编辑面板。这里钉住新形态的两个关键点：
// 只出「样式」一个区段，且取内容打的是主题接口。
{
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  let themeApiHit = 0;
  await p.route('**/api/**', r => {
    const u = new URL(r.request().url()).pathname;
    if (u === '/api/account/bootstrap') return r.fulfill({ json: { user: null } });
    if (u === '/api/meta/roles') return r.fulfill({ json: { roles: null } });
    if (u === '/api/meta/theme-edit') {
      themeApiHit++;
      return r.fulfill({
        json: {
          path: 'drafts/moonlight.css',
          showcasePath: 'drafts/theme_moonlight.html',
          themeId: 'moonlight',
          content: ':root {\n  --bg-body: #12141a;\n}',
          title: '月之明',
          canEdit: true,
          isAuthor: true,
        },
      });
    }
    return r.fulfill({ json: {} });
  });

  await p.goto('http://127.0.0.1:' + port + '/sandbox/index.html', { waitUntil: 'load' });
  await p.waitForTimeout(800);

  // 把编辑器模块在合成页面上跑起来：直接用真实的 register()，
  // 只补上它需要的 DOM 宿主，避免又写一份"复现逻辑"跟源码漂移。
  const result = await p.evaluate(async () => {
    const mk = (id, cls, tag) => {
      const el = document.createElement(tag || 'div');
      el.id = id;
      if (cls) el.className = cls;
      return el;
    };

    const block = mk('paEditorBlock', 'page-editor-block');
    block.hidden = true;
    const host = mk('paEditorHost', 'page-editor-host');
    block.appendChild(host);
    const saveBtn = mk('paEditorSave', 'page-editor-btn primary', 'button');
    const resetBtn = mk('paEditorReset', 'page-editor-btn', 'button');
    const closeBtn = mk('paEditorClose', 'page-editor-close', 'button');
    const statusEl = mk('paEditorStatus', 'page-editor-status', 'span');
    const editBtn = mk('paEditSource', 'page-action-card', 'button');

    const root = document.querySelector('.region-content') || document.body;
    [block, editBtn, saveBtn, resetBtn, closeBtn, statusEl].forEach(el => root.appendChild(el));

    window.fw.pageActions.editor.register({
      container: root,
      pagePath: '/drafts/theme_moonlight.html',
      closeAllBlocks: () => {},
      record: { authorId: 1 },
    });

    // 点「编辑」展开面板，等它把内容取回来
    editBtn.click();
    await new Promise(r => setTimeout(r, 1500));

    const tabs = Array.from(document.querySelectorAll('.page-editor-tab'));
    const cmEl = document.querySelector('.CodeMirror');
    return {
      tabLabels: tabs.map(t => t.textContent),
      visibleTabs: tabs.filter(t => !t.hidden).map(t => t.textContent),
      hasEditor: !!cmEl,
      value: cmEl && cmEl.CodeMirror ? cmEl.CodeMirror.getValue() : '',
      note: (document.querySelector('.page-editor-note') || {}).textContent || '',
    };
  });

  console.log('\n=== 板式编辑面板 ===');
  console.log('  ' + JSON.stringify(result));

  check('取内容打的是主题接口', themeApiHit === 1, String(themeApiHit));
  check('只出「样式」一个区段', result.visibleTabs.join(',') === '样式', result.visibleTabs.join(','));
  check('CodeMirror 装载了 CSS 原文', result.value.indexOf('--bg-body') !== -1, result.value);
  check('提示行讲的是板式样式', result.note.indexOf('板式') !== -1, result.note);

  await p.close();
}

// ---- 3. list-page 子项选择 ----
{
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await p.route('**/api/**', r => {
    const u = new URL(r.request().url()).pathname;
    if (u === '/api/account/bootstrap') return r.fulfill({ json: { user: null } });
    if (u === '/api/meta/roles') return r.fulfill({ json: { roles: null } });
    if (u === '/api/page') {
      // 路径必须匹配 regions.html 里声明的 prefix（region-smile 等），
      // 否则 applyData 找不到对应记录，标题会停在下发的 [No Data]。
      return r.fulfill({
        json: {
          pages: [
            { path: '/region-smile-1.html', title: '第一个区域', tags: ['区域'] },
            { path: '/region-smile-1-2.html', title: '子区域二', tags: ['区域'] },
            { path: '/region-smile-2.html', title: '第二个区域', tags: ['区域'] },
          ],
        },
      });
    }
    return r.fulfill({ json: {} });
  });

  await p.goto('http://127.0.0.1:' + port + '/regions.html', { waitUntil: 'load' });
  await p.waitForTimeout(2000);

  const r2 = await p.evaluate(() => {
    // 容器 id 由页面自己声明（regions.html 用 region-smile-list 等四个）
    const ul =
      document.getElementById('region-smile-list') ||
      document.querySelector('#region-cry-list') ||
      document.querySelector('.level-list');
    if (!ul) {
      return { found: false, ids: Array.from(document.querySelectorAll('[id$="-list"]')).map(e => e.id) };
    }
    const items = Array.from(ul.children).filter(c => c.tagName === 'LI');
    const names = items.map(li => {
      const n = li.querySelector('.list-item-name');
      return n ? n.textContent.trim() : '';
    });
    return {
      found: true,
      total: items.length,
      named: names.filter(x => x && x !== '[No Data]').length,
      first: names[0],
      subs: Array.from(ul.children).filter(c => c.classList.contains('sub')).length,
    };
  });

  console.log('\n=== list-page 子项 ===');
  console.log('  ' + JSON.stringify(r2));

  check('列表渲染出 1-99 的骨架', r2.found && r2.total >= 99, r2.total + ' 项');
  check('主区域标题被填充', r2.named >= 1, r2.named + ' 个已命名');
  check('子区域被插入', r2.subs >= 1, r2.subs + ' 个子项');

  await p.close();
}

await browser.close();
server.close();
console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
if (failures) process.exitCode = 1;
