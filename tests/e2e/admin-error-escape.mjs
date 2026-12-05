// 管理页错误信息的 XSS 转义验证
//
// 三个管理页把 e.message 直接拼进 innerHTML。这条测试：
//   1. 让接口返回含 HTML 的错误文本
//   2. 断言页面把它当文本显示，而不是执行
//   3. 同时确认正常错误信息仍然可读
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

const PAYLOAD = '<img src=x onerror="window.PWNED=1">服务器爆炸了';

// 三个页面：它们真实调用的接口，以及可选的"需要点击才发请求"的按钮
const CASES = [
  {
    file: '/admin/index.html',
    // 仪表盘在 load 时就拉数据
    click: null,
  },
  {
    file: '/admin/moderation.html',
    // 待审列表也是 load 时拉
    click: null,
  },
  {
    file: '/admin/system.html',
    // 报错日志只在点「刷新日志」时才请求 —— 不点就永远看不到错误分支
    click: '#btnLoadErrors',
  },
];

for (const c of CASES) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 100)));

  await page.route('**/api/**', async (r) => {
    const u = new URL(r.request().url()).pathname;
    if (u === '/api/account/bootstrap') {
      return r.fulfill({ json: { user: { id: 1, username: 'owner', is_owner: true } } });
    }
    if (u === '/api/meta/roles') {
      return r.fulfill({ json: { roles: { activeUserIds: [1], owners: ['owner'], admins: [] } } });
    }
    // 其余接口返回 500 + 恶意错误体
    return r.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: PAYLOAD }),
    });
  });

  await page.goto('http://127.0.0.1:' + port + c.file, { waitUntil: 'load' });
  await page.waitForTimeout(1200);

  // 有些页面的错误分支只在点击按钮后才走到
  if (c.click) {
    await page.click(c.click);
    await page.waitForTimeout(1200);
  }

  const pwned = await page.evaluate(() => window.PWNED === 1);
  // 取整个正文，不截断：侧栏（站点导航）占满前几百字符，错误信息在更后面
  const bodyText = await page.evaluate(() => document.body.innerText);

  console.log('\n=== ' + c.file + ' ===');
  console.log('  PWNED: ' + pwned);
  const hit = bodyText.indexOf('服务器爆炸了');
  console.log('  错误信息位置: ' + (hit === -1 ? '未出现' : '第 ' + hit + ' 字符'));

  check(c.file + '：脚本未被执行', pwned === false);
  check(c.file + '：无未捕获脚本错误', errors.length === 0, errors.slice(0, 2).join(' | '));
  // 错误信息本身应当可见（可读性没被转义弄丢）
  check(
    c.file + '：错误信息仍然可读',
    bodyText.indexOf('服务器爆炸了') !== -1,
    '长度 ' + bodyText.length,
  );
  // 且 HTML 标签被当文本显示
  check(
    c.file + '：HTML 标签以文本形式呈现',
    bodyText.indexOf('<img src=x') !== -1,
    '',
  );

  await page.close();
}

await browser.close();
server.close();
console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
if (failures) process.exitCode = 1;
