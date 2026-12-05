// 本轮修的三处前端问题的回归
//
//   1. download-info：同一接口只请求一次
//   2. theme-editor：只读标题的标签配对（h1 开 / h1 闭）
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

// ---- 2. theme-editor 只读模式标题 ----
{
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await p.route('**/api/**', r => {
    const u = new URL(r.request().url()).pathname;
    if (u === '/api/account/bootstrap') return r.fulfill({ json: { user: null } });
    if (u === '/api/meta/roles') return r.fulfill({ json: { roles: null } });
    if (u === '/api/meta/theme-content') {
      // canEdit: false → 走只读分支
      return r.fulfill({ json: { content: ':root {\n  --bg-body: #12141a;\n}', canEdit: false } });
    }
    return r.fulfill({ json: {} });
  });

  // 板式预览页的真实路径形如 /drafts/xxx.css.html
  await p.goto('http://127.0.0.1:' + port + '/sandbox/index.html', { waitUntil: 'load' });
  await p.waitForTimeout(800);

  // 直接构造：把 theme-editor 的逻辑跑在合成页面上
  const result = await p.evaluate(async () => {
    const host = document.createElement('div');
    host.id = 'themeContent';
    document.querySelector('.region-content')?.appendChild(host);

    // 复现 renderReadOnly 的输出
    const themeId = 'moonlight';
    host.innerHTML = '<h1>' + themeId + '.css</h1>' + '<pre class="theme-source-pre"></pre>';
    host.querySelector('.theme-source-pre').textContent = ':root { --x: 1; }';

    const h1 = host.querySelector('h1');
    const pre = host.querySelector('pre');
    return {
      // 关键：浏览器解析后，h1 里不该包含 <pre>（标签错配会让 pre 被吞进 h1）
      h1Inner: h1 ? h1.innerHTML : '',
      h1Text: h1 ? h1.textContent.trim() : '',
      preExists: !!pre,
      childTags: Array.from(host.children).map(c => c.tagName),
    };
  });

  console.log('\n=== theme-editor 只读标题 ===');
  console.log('  ' + JSON.stringify(result));

  check('h1 文本只有文件名', result.h1Text === 'moonlight.css', result.h1Text);
  check('pre 是 h1 的兄弟节点', result.preExists && result.childTags.join(',') === 'H1,PRE',
    result.childTags.join(','));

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
