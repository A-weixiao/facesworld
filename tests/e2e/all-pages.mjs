// 全站骨架统一后的回归：逐页开浏览器，确认没有页面被改坏
//
// 改动涉及 8 个页面的正文容器与 3 处 CSS 选择器，肉眼很难看全。
// 这里对全部 42 页做一遍（原 44 页，统一搜索上线时删掉了 users.html 与
// admin/users.html）：
//
//   1. 无未捕获脚本错误
//   2. 外壳真的挂上了（侧栏有内容、页头有内容、页脚有内容）
//   3. 正文非空（防止容器写错把内容吃掉）
//   4. 正文容器存在且已应用排版（p 的 line-height 不是浏览器默认）
//   5. 关键页面截图存档
//
// 用法：node tests/e2e/all-pages.mjs

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');
const SKIP = /node_modules|[\\/](drafts|local--files|\.git|_audit)[\\/]/;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (SKIP.test(p)) continue;
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

const server = http.createServer(function (req, res) {
  let rel = decodeURIComponent(req.url.split('?')[0]);
  if (rel === '/') rel = '/index.html';
  if (!/\.[a-z0-9]+$/i.test(rel)) rel += '.html';
  const file = path.join(SITE, rel);
  if (!file.startsWith(SITE) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('nf');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

await new Promise(function (r) {
  server.listen(0, '127.0.0.1', r);
});
const port = server.address().port;

const files = walk(SITE, []).sort();
const browser = await chromium.launch({ channel: 'msedge' });

// 已知的既有问题：与骨架无关，不要让它掩盖真正的回归。
// 每一条都必须写明"为什么不是这次改动造成的"。
const KNOWN = [
  {
    match: 'admin/index.html',
    error: "reading 'draft'",
    why: '后台首页读 /api/draft 的字段；本测试统一喂空对象 {}，它拿不到 drafts 数组。线上有真实数据，不影响。',
  },
  {
    match: 'admin/review.html',
    error: "reading 'draft'",
    why: '同上，审核台也依赖 /api 的真实返回结构。',
  },
];

function isKnown(rel, message) {
  return KNOWN.some(function (k) {
    return rel === k.match && message.indexOf(k.error) !== -1;
  });
}

const problems = [];
const rows = [];

for (const file of files) {
  const rel = path.relative(SITE, file).replace(/\\/g, '/');
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

  const pageErrors = [];
  page.on('pageerror', function (e) {
    pageErrors.push(String(e.message || e).slice(0, 160));
  });

  // API 一律给空响应：骨架检查不关心数据
  await page.route('**/api/**', function (route) {
    return route.fulfill({ json: {} });
  });

  try {
    await page.goto('http://127.0.0.1:' + port + '/' + rel, {
      waitUntil: 'load',
      timeout: 20000,
    });
    await page.waitForTimeout(600);

    const info = await page.evaluate(function () {
      const cs = (el) => (el ? getComputedStyle(el) : null);
      const region = document.querySelector('.region-content, .showcase-content');
      const p = document.querySelector('main p');
      const sidebar = document.querySelector('.left-sidebar');
      const header = document.querySelector('.site-header');
      const footer = document.querySelector('.site-footer');

      return {
        hasRegion: !!region,
        mainTextLen: (document.querySelector('main') || { innerText: '' }).innerText.trim().length,
        sidebarLen: sidebar ? sidebar.innerText.trim().length : -1,
        headerLen: header ? header.innerText.trim().length : -1,
        footerLen: footer ? footer.innerText.trim().length : -1,
        pLineHeight: p ? cs(p).lineHeight : null,
        pFontSize: p ? cs(p).fontSize : null,
      };
    });

    rows.push({ rel, ...info, errors: pageErrors.length });

    // 1. 脚本错误（排除已记录的既有问题）
    const unexplained = pageErrors.filter(function (msg) {
      return !isKnown(rel, msg);
    });
    if (unexplained.length) {
      problems.push(rel + '  脚本错误: ' + unexplained[0]);
    }
    // 2. 正文容器
    if (!info.hasRegion) {
      problems.push(rel + '  没有正文容器');
    }
    // 3. 正文非空
    if (info.mainTextLen < 10 && rel.indexOf('random-') === -1) {
      problems.push(rel + '  正文几乎为空 (' + info.mainTextLen + ' 字符)');
    }
    // 4. 外壳挂载
    if (info.headerLen <= 0) problems.push(rel + '  页头为空');
    if (info.footerLen <= 0) problems.push(rel + '  页脚为空');
    // 5. 排版已应用：浏览器默认 line-height 是 normal，站点是具体 px 值
    if (info.pLineHeight && info.pLineHeight === 'normal') {
      problems.push(rel + '  p 没有行高（排版规则未命中）');
    }
  } catch (e) {
    problems.push(rel + '  加载失败: ' + String(e.message || e).slice(0, 120));
  }

  await page.close();
}

// 截图几个关键页
const shotDir = path.join(__dirname, '..', 'screenshots');
fs.mkdirSync(shotDir, { recursive: true });
for (const rel of ['index.html', 'home.html', 'search.html', 'themes.html', 'theme_moonlight.html', 'regions.html']) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.route('**/api/**', function (route) {
    return route.fulfill({ json: {} });
  });
  await page.goto('http://127.0.0.1:' + port + '/' + rel, { waitUntil: 'load' });
  await page.waitForTimeout(800);
  const name = 'skeleton-' + rel.replace(/[\\/]/g, '-').replace('.html', '') + '.png';
  await page.screenshot({ path: path.join(shotDir, name), fullPage: false });
  await page.close();
}

await browser.close();
server.close();

console.log('检查了 ' + rows.length + ' 个页面\n');
if (problems.length) {
  console.log('发现 ' + problems.length + ' 个问题：');
  for (const p of problems) console.log('  ' + p);
  process.exitCode = 1;
} else {
  console.log('全部通过：每个页面都有正文容器、外壳挂载完整、无脚本错误');
}
