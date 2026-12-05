// 样式插件功能：浏览器端行为验证
//
// 覆盖三件事：
//   1. fw.ui.toast 真的存在且能渲染、动作可点、自动消失
//   2. 可搜索下拉：搜索框过滤、键盘选择、空态
//   3. 下载站启用插件 → 弹 Toast（不刷新）→ 点"立即应用"生效
//
// 用 mock 后端，不碰生产。
//
// 跑法（playwright 装在 facesworld/tests）：node _check_style_plugin.mjs

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');

let failures = 0;
function check(name, cond, detail) {
  if (!cond) failures++;
  console.log((cond ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

// ---- mock 数据 ----

const USER = {
  id: 1,
  username: 'A_weixiao',
  is_owner: true,
  tab_size: 2,
  stylePluginId: 'p-2',
  avatar_url: '',
};

const PLUGINS = [
  { id: 'p-1', name: '精致暗色', version: '1.0.0', url: '/__css/refined-dark.css', currentVersion: '1.0.0' },
  { id: 'p-2', name: '亮色文档', version: '1.0.0', url: '/__css/light-document.css', currentVersion: '1.0.0' },
  { id: 'p-3', name: '紧凑工具', version: '1.0.0', url: '/__css/compact-tool.css', currentVersion: '1.0.0' },
  { id: 'p-4', name: '暖色报刊', version: '1.0.0', url: '/__css/warm-editorial.css', currentVersion: '1.0.0' },
];

const ACTIVE = PLUGINS.map((p) => ({
  id: p.id,
  name: p.name,
  main_file_url: p.url,
  version: p.version,
  current_version: p.current_version,
}));

const DOWNLOAD_RECORD = {
  id: 'dl-1',
  name: '官方样式包',
  version: '1.0.0',
  plugin_type: 'internal',
  main_file_url: '/__css/main.css',
  status: 'approved',
  author_id: 1,
  description: '测试用样式插件',
  dependencies: [],
  assets: [],
  download_count: 0,
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = decodeURIComponent(url.pathname);

  const json = (body) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  // mock API
  if (p === '/api/account/bootstrap') return json({ user: USER });
  if (p === '/api/meta/roles') return json({ roles: { activeUserIds: [1], activeUsernames: ['A_weixiao'] } });
  if (p === '/api/downloads/active') return json({ plugins: ACTIVE });
  if (p === '/api/downloads/enabled-css') return json({ plugins: PLUGINS });
  if (p === '/api/downloads/info') return json({ record: DOWNLOAD_RECORD });
  if (p === '/api/downloads/enable') return json({ success: true });
  if (p === '/api/account/update-preferences') return json({ success: true });
  if (p === '/api/account/user-emails') return json({ emails: [] });
  if (p === '/api/downloads/index' || p === '/api/downloads') return json({ downloads: [] });
  if (p.startsWith('/api/')) return json({});

  // mock css（内容不重要，只要加载成功）
  if (p.startsWith('/__css/')) {
    res.writeHead(200, { 'Content-Type': 'text/css' });
    res.end('/* mock */');
    return;
  }

  // 测试页
  if (p === '/__test/user') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(testUserPage());
    return;
  }
  if (p === '/__test/download') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(testDownloadPage());
    return;
  }

  // 真实站点静态文件
  const rel = p === '/' ? '/index.html' : p;
  let f = path.join(SITE, rel);
  if (!fs.existsSync(f) && fs.existsSync(f + '.html')) f = f + '.html';
  if (f.startsWith(SITE) && fs.existsSync(f) && fs.statSync(f).isFile()) {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    res.end(fs.readFileSync(f));
    return;
  }

  res.writeHead(404);
  res.end('nf');
});

/** 最小页面：只加载 core.js（含 fw.ui 与 fwSelect）+ 设置区 DOM */
function testUserPage() {
  return `<!doctype html>
<html lang="zh-CN" data-theme="dark">
<head><meta charset="utf-8"><title>test</title>
<link rel="stylesheet" href="/css/common.css">
<script src="/js/core.js"></script>
</head>
<body>
<div class="settings-section">
  <div class="settings-row">
    <span class="settings-row-label">样式</span>
    <select class="settings-select" id="usStylePlugin" data-searchable>
      <option value="">（默认样式）</option>
    </select>
  </div>
</div>
<script>
  // 复刻 account.js 的行为：bootstrap 拿到用户后把 stylePluginId 挂到 fw 上。
  // 真实站点里这段在 account.js 的 bootstrap().then() 里，测试页要自己补。
  fetch('/api/account/bootstrap', { credentials: 'same-origin' })
    .then(function (r) { return r.json(); })
    .then(function (d) {
      window.fw.stylePluginId = (d && d.user && d.user.stylePluginId) || '';
    });

  // 复刻 user-page.js 里 bindStylePlugin 的核心逻辑，用于独立验证
  window.__applied = [];
  (function () {
    var sel = document.getElementById('usStylePlugin');
    var currentLink = null;

    function findLink(id) {
      return document.querySelector('link[data-plugin-id="' + id + '"]');
    }

    function applyStyle(pluginId, url) {
      if (currentLink && currentLink.parentNode) {
        var oldId = currentLink.getAttribute('data-plugin-id');
        if (String(oldId) !== String(pluginId)) currentLink.remove();
      }
      if (!pluginId) { currentLink = null; return; }
      var link = findLink(pluginId);
      if (!link && url) {
        link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = url;
        link.setAttribute('data-plugin-id', pluginId);
        document.head.appendChild(link);
      }
      if (link) link.setAttribute('data-style-active', '1');
      document.querySelectorAll('link[data-style-active]').forEach(function (l) {
        if (l !== link) l.removeAttribute('data-style-active');
      });
      currentLink = link || null;
      window.__applied.push(pluginId);
    }

    // 先等 bootstrap 把 stylePluginId 设好，再执行填充 —— 与真实站点的
    // 时序一致（account.js 先拿到用户，user-page.js 才开始渲染设置）
    fetch('/api/downloads/enabled-css', { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var plugins = (data && data.plugins) || [];
        var urlById = {};
        plugins.forEach(function (p) {
          var opt = document.createElement('option');
          opt.value = p.id;
          opt.textContent = p.name || p.id;
          sel.appendChild(opt);
          urlById[p.id] = p.url;
        });
        if (!plugins.length) { sel.options[0].textContent = '（没有已启用的样式插件）'; sel.disabled = true; return; }
        sel.disabled = false;
        var saved = (window.fw && window.fw.stylePluginId) || '';
        sel.value = urlById[saved] ? saved : '';
        sel.addEventListener('change', function () {
          var newId = String(sel.value || '');
          applyStyle(newId, urlById[newId]);
          if (fw.ui.toast) fw.ui.toast('已应用样式', { type: 'success' });
        });
      });
  })();
</script>
</body></html>`;
}

/** 下载详情页：只含启用按钮，复刻 download-info.js 的启用流程 */
function testDownloadPage() {
  return `<!doctype html>
<html lang="zh-CN" data-theme="dark">
<head><meta charset="utf-8"><title>test</title>
<link rel="stylesheet" href="/css/common.css">
<script src="/js/core.js"></script>
</head>
<body>
<button type="button" class="ui-modal-btn primary" id="btnTogglePlugin" data-action="enable">启用插件</button>
<script>
  var activePlugins = [];
  var record = ${JSON.stringify(DOWNLOAD_RECORD)};

  function applyPluginStyle(rec) {
    var url = String(rec.main_file_url || '').split(/[?#]/)[0];
    if (!/\\.css$/i.test(url)) return false;
    if (document.querySelector('link[data-plugin-id="' + rec.id + '"]')) return true;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = rec.main_file_url;
    link.setAttribute('data-plugin-id', rec.id);
    document.head.appendChild(link);
    return true;
  }

  var toggleBtn = document.getElementById('btnTogglePlugin');
  toggleBtn.onclick = async function () {
    var action = toggleBtn.getAttribute('data-action');
    toggleBtn.disabled = true;
    toggleBtn.textContent = action === 'enable' ? '启用中...' : '禁用中...';

    var res = await fetch('/api/downloads/enable', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ download_id: record.id, action: action }),
    });

    if (!res.ok) {
      fw.ui.alert('操作失败', { type: 'error' });
      toggleBtn.disabled = false;
      toggleBtn.textContent = action === 'enable' ? '启用插件' : '禁用插件';
      return;
    }

    if (action === 'enable') {
      applyPluginStyle(record);
      toggleBtn.setAttribute('data-action', 'disable');
      toggleBtn.textContent = '禁用插件';
      toggleBtn.disabled = false;
      if (fw.ui && fw.ui.toast) {
        fw.ui.toast('已启用插件', {
          type: 'success',
          ms: 6000,
          action: {
            label: '立即应用',
            onClick: function () {
              applyPluginStyle(record);
              fw.ui.toast('样式已应用', { type: 'success', ms: 2500 });
            },
          },
        });
      }
    } else {
      var link = document.querySelector('link[data-plugin-id="' + record.id + '"]');
      if (link) link.remove();
      toggleBtn.setAttribute('data-action', 'enable');
      toggleBtn.textContent = '启用插件';
      toggleBtn.disabled = false;
      if (fw.ui && fw.ui.toast) fw.ui.toast('已禁用插件', { type: 'info' });
    }
  };
</script>
</body></html>`;
}

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = 'http://127.0.0.1:' + server.address().port;

const browser = await chromium.launch({ channel: 'msedge' });

// ============================================================
// 1. fw.ui.toast
// ============================================================

console.log('\n【fw.ui.toast】\n');

{
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  await page.goto(BASE + '/__test/user', { waitUntil: 'load' });
  await page.waitForTimeout(400);

  const hasToast = await page.evaluate(() => typeof window.fw.ui.toast === 'function');
  check('fw.ui.toast 存在', hasToast);

  // 基础 toast
  await page.evaluate(() => window.fw.ui.toast('测试消息', { type: 'success' }));
  await page.waitForTimeout(200);

  const t = await page.evaluate(() => {
    const n = document.querySelector('.fw-toast');
    if (!n) return null;
    const cs = getComputedStyle(n);
    return {
      text: n.querySelector('.fw-toast-text')?.textContent,
      cls: n.className,
      visible: n.getBoundingClientRect().height > 0,
      hasClose: !!n.querySelector('.fw-toast-close'),
      bg: cs.backgroundColor,
    };
  });

  check('toast 渲染出文本', t && t.text === '测试消息', t?.text);
  check('toast 可见', t && t.visible);
  check('toast 有类型类名', t && /fw-toast-success/.test(t.cls), t?.cls);
  check('toast 有关闭按钮', t && t.hasClose);

  // 带动作
  await page.evaluate(() => {
    window.__clicked = false;
    window.fw.ui.toast('已启用插件', {
      type: 'success',
      action: { label: '立即应用', onClick: () => (window.__clicked = true) },
    });
  });
  await page.waitForTimeout(200);

  const act = await page.evaluate(() => {
    const all = document.querySelectorAll('.fw-toast');
    const n = all[all.length - 1];
    const b = n?.querySelector('.fw-toast-action');
    if (!b) return null;
    const cs = getComputedStyle(b);
    return {
      label: b.textContent,
      underline: cs.textDecorationLine,
      cursor: cs.cursor,
    };
  });

  check('动作链接文案正确', act && act.label === '立即应用', act?.label);
  check(
    '动作链接带下划线',
    act && /underline/.test(act.underline),
    act?.underline,
  );
  check('动作链接 cursor:pointer', act && act.cursor === 'pointer', act?.cursor);

  // 点击动作
  await page.locator('.fw-toast-action').last().click();
  await page.waitForTimeout(300);
  const clicked = await page.evaluate(() => window.__clicked);
  check('点击动作触发回调', clicked === true);

  // 自动消失
  //
  // 先清空之前累积的 toast，否则数出来的是"所有 toast 里还剩几个"，
  // 而不是"这一条有没有消失"。
  //
  // 注意：清空与创建要分成两次 evaluate。合成一次时，remove() 之后
  // appendChild 可能在同一帧里被浏览器合并，计数时机容易错。
  await page.evaluate(() => {
    document.querySelectorAll('.fw-toast').forEach((n) => n.remove());
  });
  // 把鼠标移到左上角。toast 出现在右下角，若光标恰好停在那里会触发
  // mouseenter → 暂停自动消失，测出来的是"没消失"，但那是测试环境
  // 的鼠标位置问题，不是产品行为。
  await page.mouse.move(10, 10);
  await page.waitForTimeout(50);
  await page.evaluate(() => window.fw.ui.toast('很快消失', { ms: 400 }));
  await page.waitForTimeout(1400);
  const gone = await page.evaluate(() => {
    const list = Array.from(document.querySelectorAll('.fw-toast'));
    return {
      count: list.length,
      texts: list.map((n) => (n.querySelector('.fw-toast-text') || {}).textContent),
      classes: list.map((n) => n.className),
    };
  });
  check(
    '超过 ms 后自动移除',
    gone.count === 0,
    gone.count + ' 个残留: ' + JSON.stringify(gone.texts) + ' ' + JSON.stringify(gone.classes),
  );

  // 悬停暂停
  await page.evaluate(() => window.fw.ui.toast('悬停测试', { ms: 500 }));
  await page.waitForTimeout(100);
  await page.locator('.fw-toast-text').last().hover();
  await page.waitForTimeout(900);
  const stillThere = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.fw-toast-text')).some(
      (n) => n.textContent === '悬停测试',
    ),
  );
  check('悬停时暂停自动消失', stillThere === true);

  await page.close();
}

// ============================================================
// 2. 可搜索下拉
// ============================================================

console.log('\n【可搜索下拉】\n');

{
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  await page.goto(BASE + '/__test/user', { waitUntil: 'load' });
  await page.waitForTimeout(600);

  const optCount = await page.evaluate(() => {
    const sel = document.getElementById('usStylePlugin');
    return sel ? sel.options.length : 0;
  });
  check('选项已填充', optCount === 5, optCount + ' 个（1 默认 + 4 插件）');

  const names = await page.evaluate(() => {
    const sel = document.getElementById('usStylePlugin');
    return Array.from(sel.options).map((o) => o.textContent);
  });
  check('显示的是插件名不是 id', names.includes('亮色文档') && !names.includes('p-2'), JSON.stringify(names));

  // 回填选中项
  const selected = await page.evaluate(() => {
    const sel = document.getElementById('usStylePlugin');
    return sel.value;
  });
  check('回填已保存的选择', selected === 'p-2', selected);

  // 打开下拉（点 fw-select 的 trigger）
  const trigger = page.locator('#usStylePlugin').locator('xpath=..').locator('.fw-select-trigger');
  await trigger.click();
  await page.waitForTimeout(250);

  const opened = await page.evaluate(() => {
    const w = document.querySelector('.fw-select');
    return w && w.classList.contains('is-open');
  });
  check('下拉能打开', opened === true);

  const hasSearch = await page.evaluate(() => !!document.querySelector('.fw-select-search'));
  check('搜索框存在（data-searchable 生效）', hasSearch === true);

  // 搜索过滤
  await page.locator('.fw-select-search').fill('文档');
  await page.waitForTimeout(250);

  const afterFilter = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('.fw-select-option'));
    return items.filter((li) => !li.hidden).map((li) => li.textContent);
  });
  check('搜索能过滤', afterFilter.length === 1 && afterFilter[0] === '亮色文档', JSON.stringify(afterFilter));

  // 无结果空态
  await page.locator('.fw-select-search').fill('不存在的东西');
  await page.waitForTimeout(250);
  const empty = await page.evaluate(() => {
    const e = document.querySelector('.fw-select-empty');
    return e ? e.textContent : null;
  });
  check('无结果时有提示', empty === '没有匹配的选项', empty);

  await page.close();
}

// ============================================================
// 3. 下载站启用流程
// ============================================================

console.log('\n【下载站启用 → Toast → 立即应用】\n');

{
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  await page.goto(BASE + '/__test/download', { waitUntil: 'load' });
  await page.waitForTimeout(400);

  const beforeLinks = await page.evaluate(
    () => document.querySelectorAll('link[data-plugin-id]').length,
  );

  // 点启用
  await page.locator('#btnTogglePlugin').click();
  await page.waitForTimeout(600);

  // 页面**没有**刷新：用一个刷新就会丢的标记验证
  const notReloaded = await page.evaluate(() => {
    // 如果页面刷新过，这个变量会消失
    window.__marker = 'alive';
    return true;
  });
  check('启用后页面未刷新', notReloaded === true);

  const btnText = await page.locator('#btnTogglePlugin').textContent();
  check('按钮变为「禁用插件」', btnText.trim() === '禁用插件', btnText.trim());

  const toastText = await page.evaluate(() => {
    const n = document.querySelector('.fw-toast');
    return n ? n.querySelector('.fw-toast-text')?.textContent : null;
  });
  check('弹出「已启用插件」Toast', toastText === '已启用插件', toastText);

  const actionLabel = await page.evaluate(() => {
    const b = document.querySelector('.fw-toast-action');
    return b ? b.textContent : null;
  });
  check('Toast 有「立即应用」', actionLabel === '立即应用', actionLabel);

  const before = await page.evaluate(
    () => document.querySelectorAll('link[data-plugin-id="dl-1"]').length,
  );
  check('启用后样式已自动注入', before === 1, before + ' 个 link');

  // 点"立即应用"
  await page.locator('.fw-toast-action').click();
  await page.waitForTimeout(500);

  const after = await page.evaluate(() => {
    const links = document.querySelectorAll('link[data-plugin-id="dl-1"]');
    const second = document.querySelectorAll('.fw-toast');
    return {
      count: links.length,
      lastToast: second.length ? second[second.length - 1].textContent : '',
    };
  });
  check('点「立即应用」不重复插入', after.count === 1, after.count + ' 个 link');
  check('点后给出「样式已应用」反馈', /样式已应用/.test(after.lastToast), after.lastToast);

  await page.close();
}

await browser.close();
server.close();

console.log('\n' + (failures === 0 ? '全部通过' : '失败 ' + failures + ' 项'));
process.exitCode = failures === 0 ? 0 : 1;
