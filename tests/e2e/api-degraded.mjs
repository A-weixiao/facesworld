// API 全挂时的降级表现
//
// "没有未捕获异常"不等于"用户看得到东西"。这里检查：接口挂了之后，
// 每个页面是否仍然给出可理解的说明，而不是空白或卡在"加载中"。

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

// 有数据依赖的页面：接口挂了必须有"加载失败/暂无/正在加载"之类的说明
const pages = [
  'index.html', 'home.html', 'search.html', 'themes.html',
  'regions.html', 'documents.html', 'forum.html', 'users.html',
  'sandbox/index.html', 'sandbox/search.html',
  'download/index.html', 'download/info.html',
  'admin/index.html', 'admin/users.html', 'admin/review.html',
];

// 这些页面在用户主动操作之前本来就没有正文（搜索型 / 管理型）。
// 它们的"失败提示"要等交互后才出现，不适合用"静态正文有没有内容"来判。
// admin/users.html 的搜索失败提示由 tests/e2e/admin-users-probe.mjs 覆盖。
const INTERACTION_FIRST = new Set(['admin/users.html']);

const problems = [];

for (const rel of pages) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await p.route('**/api/**', r => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }));

  try {
    await p.goto('http://127.0.0.1:' + port + '/' + rel, { waitUntil: 'load', timeout: 20000 });
    await p.waitForTimeout(2000);

    const info = await p.evaluate(() => {
      const main = document.querySelector('main');
      const text = main ? main.innerText.trim() : '';
      // 页面里的"状态文本"：加载中 / 失败 / 暂无 / 空
      const statusWords = /(加载|失败|错误|暂无|还没有|没有|空|重试|出错了)/;
      // 是否仍停留在"正在加载..."这种中间态
      const stuck = /(正在加载|加载中)/.test(text) && !/(失败|错误|暂无|没有)/.test(text);
      return {
        textLen: text.length,
        head: text.slice(0, 120).replace(/\s+/g, ' '),
        hasStatus: statusWords.test(text),
        stuck: stuck,
      };
    });

    // 判据：有降级文案（暂无/失败/错误…）就算通过，哪怕只有寥寥几字；
    // 真正的问题是"空白"或"卡在加载中"。
    if (INTERACTION_FIRST.has(rel)) {
      // 跳过：这类页面要交互后才出内容
    } else if (!info.hasStatus && info.textLen < 20) {
      problems.push({ rel, why: '接口失败后既没内容也没提示（' + info.textLen + ' 字符）', head: info.head });
    } else if (info.stuck) {
      problems.push({ rel, why: '卡在"正在加载"，没有失败提示', head: info.head });
    }
  } catch (e) {
    problems.push({ rel, why: '加载超时/失败: ' + String(e.message).slice(0, 80), head: '' });
  }

  await p.close();
}

await browser.close();
server.close();

if (!problems.length) {
  console.log('全部页面在 API 全挂时都有可见内容与状态提示。');
} else {
  console.log('发现 ' + problems.length + ' 个页面在接口失败时表现不好：\n');
  for (const x of problems) {
    console.log('  ' + x.rel.padEnd(24) + x.why);
    if (x.head) console.log('     正文开头: ' + x.head);
  }
  process.exitCode = 1;
}
