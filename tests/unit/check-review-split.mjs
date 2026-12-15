// 拆分前后行为对比
//
// 用同一个假后端分别喂给旧版（内联 1637 行）与新版（外链模块），
// 逐个 hash 场景比对 DOM 文本。任何差异都说明拆分改坏了行为。
//
// 旧版从 git 历史里取（拆分前的那个提交），不依赖任何本地临时文件 ——
// 否则这个测试换台机器就跑不了。
//
// 跑法：node tests/check-review-split.mjs

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');

let failures = 0;
function check(name, cond, detail) {
  if (!cond) failures++;
  console.log((cond ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

// ============================================================
// 取拆分前的 review.html
// ============================================================
//
// 拆分之后，HEAD 里的 review.html 只剩 55 行。要对比就得拿拆分前的版本。
//
// 策略：从 HEAD 往前找最近一个"体积 > 20KB"的 admin/review.html 版本。
// 这样无论拆分提交是否已入库、后续又改了几次，都能找到真正的内联版。
function findOldReviewHtml() {
  // 先看一眼工作区里的是不是已经是新版
  const worktree = fs.readFileSync(path.join(SITE, 'admin/review.html'), 'utf8');

  // 从 HEAD 开始逐版本往前找
  let refs = [];
  try {
    refs = execFileSync(
      'git',
      ['log', '--format=%H', '--', 'admin/review.html'],
      { cwd: SITE, encoding: 'utf8', maxBuffer: 1024 * 1024 },
    )
      .trim()
      .split('\n')
      .filter(Boolean);
  } catch (e) {
    return { html: null, reason: 'git log 失败：' + e.message };
  }

  for (const ref of refs) {
    try {
      const html = execFileSync('git', ['show', ref + ':admin/review.html'], {
        cwd: SITE,
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
      });
      // 内联版是 68KB 左右，拆分版只有 2KB。用它区分。
      if (html.length > 20000) return { html, ref, worktree };
    } catch (e) {
      // 这个 ref 里没有该文件，继续往前
    }
  }

  return { html: null, reason: 'git 历史里找不到内联版 review.html', worktree };
}

const oldReview = findOldReviewHtml();
if (!oldReview.html) {
  console.error('无法取得拆分前的 review.html：' + oldReview.reason);
  console.error('本测试需要 git 历史里有拆分前的内联版本。');
  process.exit(1);
}

const OLD_HTML = oldReview.html;
console.log('旧版 review.html：' + OLD_HTML.length + ' 字节（commit ' + oldReview.ref.slice(0, 7) + '）\n');

// ============================================================
// 假站点：提供 review.html（新旧）+ 静态资源 + 假 API
// ============================================================

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
};

const REPORT_INFO = {
  path: 'drafts/sample.html',
  title: '示例草稿',
  tags: ['测试'],
  status: 'pending',
  authorId: 2,
  canReview: true,
  rejectReason: null,
  decidedAt: null,
  type: 'draft',
  content: '<p>新内容</p>',
  originalContent: '<p>旧内容</p>',
  authorName: 'someone',
};

const TAG_INFO = {
  id: 'tr-abc',
  status: 'pending',
  pagePath: '/regions.html',
  pageTitle: '地区总览',
  tags: ['新标签'],
  requestedBy: 'someone',
  canReview: true,
};

const DOWNLOAD_INFO = {
  id: 7,
  name: '示例资源',
  status: 'pending',
  canReview: true,
  author: 'someone',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  // 旧版：用 git 里取出来的内联版
  if (p === '/__old/review.html') {
    res.writeHead(200, { 'Content-Type': MIME['.html'] });
    res.end(OLD_HTML);
    return;
  }

  // 新版：仓库里的真实文件
  if (p === '/admin/review.html') {
    res.writeHead(200, { 'Content-Type': MIME['.html'] });
    res.end(fs.readFileSync(path.join(SITE, 'admin/review.html')));
    return;
  }

  // 假 API
  //
  // 注意：这里的路径要**同时**覆盖新旧两套。
  //   · 新版（工作区里的 admin/review/*.js）请求重组后的新路径
  //   · 旧版（从 git 历史取出的内联 review.html）请求重组前的旧路径
  // 只提供一套的话，另一版会拿到 {}，两边渲染出的文本自然对不上 ——
  // 而这个测试要对比的是"拆分前后行为一致"，不是"新旧 URL 一致"。
  if (p.startsWith('/api/')) {
    let body = {};
    // 审核详情
    if (p === '/api/review/info' || p === '/api/review-info') body = REPORT_INFO;
    // 举报详情
    else if (p === '/api/moderation/report-info' || p === '/api/report-info')
      body = { id: 'r1', status: 'pending', target: '/x.html', reason: '测试', canReview: true };
    // 标签审核
    else if (p === '/api/review/tag-info' || p === '/api/tag-review-info') body = TAG_INFO;
    else if (p === '/api/downloads/info') body = DOWNLOAD_INFO;
    else if (p === '/api/moderation/report-stats' || p === '/api/report-stats')
      body = { total: 3, pending: 1, resolved: 2 };
    else if (p === '/api/moderation/logs' || p === '/api/admin-logs') body = { logs: [] };
    else if (p === '/api/meta/logs' || p === '/api/error-logs') body = { errors: [] };
    else if (p === '/api/review/list' || p === '/api/review-list') body = { drafts: [], images: [] };
    else body = {};

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
    return;
  }

  // 静态资源
  const file = path.join(SITE, p);
  if (file.startsWith(SITE) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
    return;
  }

  res.writeHead(404);
  res.end('not found');
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const BASE = 'http://127.0.0.1:' + port;

// ============================================================
// 场景：每个 hash 都要在新旧版本下得到相同文本
// ============================================================

const SCENARIOS = [
  { name: '列表页（无 hash）', hash: '' },
  { name: '草稿审核', hash: '#path=drafts/sample.html' },
  { name: '举报详情', hash: '#report=r1' },
  { name: '标签审核', hash: '#tag=tr-abc' },
  { name: '资源审核', hash: '#download=7' },
  { name: '统计页', hash: '#stats' },
  { name: '操作日志', hash: '#logs' },
  { name: '错误日志', hash: '#errors' },
];

async function render(browser, basePath, hash) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await page.goto(BASE + basePath + hash, { waitUntil: 'load' });
  await page.waitForTimeout(700);

  const text = await page.evaluate(() => {
    const el = document.getElementById('rvContent');
    return el ? el.textContent.replace(/\s+/g, ' ').trim() : '(no content)';
  });

  const title = await page.evaluate(() => {
    const el = document.getElementById('reviewPageTitle');
    return el ? el.textContent : '';
  });
  await page.close();
  return { text, title, errors };
}

const browser = await chromium.launch({ channel: 'msedge' });

try {
  for (const sc of SCENARIOS) {
    const oldR = await render(browser, '/__old/review.html', sc.hash);
    const newR = await render(browser, '/admin/review.html', sc.hash);

    check(
      sc.name + '：渲染文本一致',
      oldR.text === newR.text,
      oldR.text === newR.text
        ? ''
        : '旧=' + JSON.stringify(oldR.text.slice(0, 80)) + ' 新=' + JSON.stringify(newR.text.slice(0, 80)),
    );

    // 标题不比。旧版的 h1 没有 id="reviewPageTitle"（原 HTML 只有 <h1>审核页</h1>），
    // 于是旧版 ctx.titleEl 恒为 null、标题永远不更新 —— 那正是 D-3 这条缺陷：
    // 带 ?type= 时新版会抛 TypeError 整页卡死。修好之后新版标题取到真元素，
    // 旧版仍为空，两边必然不相等。
    //
    // 上面这些场景都没带 ?type=，所以标题本来就该保持「审核页」；
    // 带 ?type= 的标题行为由 tests/unit/review-boot.mjs 覆盖。
    check(
      sc.name + '：标题为页面默认',
      newR.title === '审核页',
      JSON.stringify(newR.title),
    );

    check(
      sc.name + '：新版无脚本错误',
      newR.errors.filter((e) => !/favicon|404/.test(e)).length === 0,
      newR.errors.slice(0, 2).join(' | '),
    );
  }
} finally {
  await browser.close();
  server.close();
}

// ============================================================
// 结构检查
// ============================================================

const html = fs.readFileSync(path.join(SITE, 'admin/review.html'), 'utf8');
check('review.html 不再含内联 <style>', !/<style>/.test(html));
check('review.html 不再含无 src 的 <script>', !/<script>/.test(html));
check('review.html 行数降到 100 以内', html.split('\n').length < 100, html.split('\n').length + ' 行');

for (const f of ['context.js', 'draft.js', 'tag.js', 'download.js', 'report.js', 'stats.js', 'list.js', 'ban.js', 'app.js', 'review.css']) {
  check('模块存在：' + f, fs.existsSync(path.join(SITE, 'admin/review', f)));
}

console.log('\n' + (failures === 0 ? '全部通过' : '失败 ' + failures + ' 项'));
process.exitCode = failures === 0 ? 0 : 1;
