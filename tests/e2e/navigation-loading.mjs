import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');
const MIME = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

const server = http.createServer(function (req, res) {
  let rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (rel === '/') rel = '/index.html';
  if (!/\.[a-z0-9]+$/i.test(rel)) rel += '.html';
  const file = path.join(SITE, rel);
  if (!file.startsWith(SITE) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

await new Promise(function (resolve) {
  server.listen(0, '127.0.0.1', resolve);
});

const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const origin = 'http://127.0.0.1:' + server.address().port;

await page.route('**/api/**', function (route) {
  return route.fulfill({ json: {} });
});
await page.route('https://challenges.cloudflare.com/**', function (route) {
  return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
});
await page.goto(origin + '/regions.html', { waitUntil: 'load' });
await page.waitForFunction('window.fw && window.fw.navigation');

async function checkLoading(pathname, kind, expectedSkeleton) {
  let markStarted;
  let releaseRoute;
  const started = new Promise(function (resolve) { markStarted = resolve; });
  const gate = new Promise(function (resolve) { releaseRoute = resolve; });
  const expectedPath = new URL(pathname, origin).pathname;
  const matcher = '**' + expectedPath + '**';

  await page.route(matcher, async function (route) {
    markStarted();
    await gate;
    await route.continue();
  });

  await page.evaluate(function (path) {
    window.__pendingNavigation = window.fw.navigation.navigate(path);
  }, pathname);
  await started;

  const state = await page.evaluate(function (expectedSelector) {
    const main = document.querySelector('.page-container');
    const loading = main && main.firstElementChild;
    const skeleton = loading && loading.querySelector(expectedSelector);
    return {
      childCount: main ? main.children.length : 0,
      loadingKind: loading && loading.dataset.loadingKind,
      status: loading && loading.querySelector('.fw-page-loading-status')?.textContent.trim(),
      skeletonCount: loading && loading.querySelectorAll(expectedSelector).length,
      skeletonHidden: loading && loading.querySelector('.fw-page-loading-skeleton')?.getAttribute('aria-hidden'),
      skeletonAnimation: skeleton && getComputedStyle(skeleton, '::after').animationName,
      spinnerAnimation: loading && getComputedStyle(loading.querySelector('.fw-page-loading-spinner')).animationName,
    };
  }, expectedSkeleton);

  assert.equal(state.childCount, 1, pathname + ' should clear previous main content');
  assert.equal(state.loadingKind, kind, pathname + ' should select the right loader');
  assert.match(state.status, /正在加载/);
  assert.ok(state.skeletonCount > 0, pathname + ' should show a matching skeleton');
  assert.equal(state.skeletonHidden, 'true', 'skeleton details should be hidden from assistive technology');
  assert.equal(state.skeletonAnimation, 'fw-skeleton-shimmer');
  assert.equal(state.spinnerAnimation, 'fw-page-spin');

  releaseRoute();
  await page.evaluate(async function () {
    await window.__pendingNavigation;
    delete window.__pendingNavigation;
  });
  await page.waitForFunction(function (path) {
    return location.pathname === path && !document.querySelector('.fw-page-loading');
  }, expectedPath);
  await page.unroute(matcher);
}

await checkLoading('/themes.html', 'list', '.fw-loading-card');
await checkLoading('/login.html?mode=register', 'account', '.fw-loading-account-form');
await checkLoading('/admin/index.html', 'dashboard', '.fw-loading-stat');
await checkLoading('/rules.html', 'article', '.fw-loading-article-block');

await page.route('**/users/demo', function (route) {
  return route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html lang="zh-CN"><head><title>Demo</title><link rel="stylesheet" href="/css/common.css"></head>
      <body><aside class="left-sidebar" id="leftSidebar"></aside><button class="sidebar-toggle" id="sidebarToggle"></button>
      <div class="wiki-wrapper"><header class="site-header"></header><main class="page-container"><div class="region-content"><h1>Demo</h1></div></main><footer class="site-footer"></footer></div>
      <script src="/js/boot.js" data-preset="base"></script></body></html>`,
  });
});
await checkLoading('/users/demo', 'profile', '.fw-loading-profile-body');

await browser.close();
await new Promise(function (resolve, reject) {
  server.close(function (error) {
    if (error) reject(error);
    else resolve();
  });
});

console.log('PASS page navigation uses list, account, and profile skeleton loaders');
