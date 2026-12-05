// 错误页的 decodeURIComponent 未捕获
//
// 403/404/500/503.html 都对 URL 参数调 decodeURIComponent，没有 try/catch。
// decodeURIComponent('%') 会抛 URIError —— 而这个异常发生在页面自己的
// 脚本里，结果是"错误页自己也坏了"：路径不显示、按钮绑不上。
//
// 这与 _lib/maintenance.js 的 hasBypass、_lib/auth.js 的 getCookie 是
// 同一类 bug 的第三次复发。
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

// 四种畸形编码：裸 %、截断的 UTF-8、非法十六进制
const BAD = ['%', '%E0%A4%A', '%zz', '%GG'];

for (const file of ['403.html', '500.html', '503.html']) {
  for (const bad of BAD) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 80)));

    await page.goto(
      'http://127.0.0.1:' + port + '/' + file + '?from=' + bad + '&error=' + bad,
      { waitUntil: 'load' },
    );
    await page.waitForTimeout(300);

    const st = await page.evaluate(() => ({
      pathText: (document.getElementById('sorryPath') || {}).textContent || '',
      hasError: !!document.querySelector('.sorry-detail:not([hidden])'),
      retryBound: !!document.getElementById('sorryRetry'),
    }));

    const label = file + ' ?from=' + bad;
    console.log('\n=== ' + label + ' ===');
    console.log('  脚本错误: ' + JSON.stringify(errors));
    console.log('  路径文本: ' + JSON.stringify(st.pathText.slice(0, 40)));

    check(label + '：不抛脚本错误', errors.length === 0, errors.join(' | '));
    // 路径区应当仍有内容（降级显示原始值，而不是空）
    check(
      label + '：路径区非空',
      st.pathText.trim().length > 0,
      JSON.stringify(st.pathText.slice(0, 30)),
    );

    await page.close();
  }
}

await browser.close();
server.close();
console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
if (failures) process.exitCode = 1;
