// sitemap 与 robots.txt 的范围必须一致
//
// ── 为什么要有这个测试 ─────────────────────────────────────────
//
// pages 表是"所有被索引过的页面"，里面既有主站内容页，也有 admin /
// sandbox / download 子站页面和搜索结果页。sitemap 原来无条件把整张表
// 写出去，于是主动邀请爬虫抓 15 条「robots 禁止 + HTTP noindex」的地址：
//
//   · Search Console 里大量「已提交但被 robots.txt 屏蔽」的警告
//   · 抓取预算被稀释，真正的内容页排在后面
//
// 这个测试从生产代码里抽出 isBlocked，用真实 pages.json 复核，
// 不复制实现。
//
// 用法：node --test tests/unit/sitemap-scope.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');

const sitemapSrc = fs.readFileSync(path.join(SITE, 'functions/sitemap.xml.js'), 'utf8');

/** 从生产源码抽出 isBlocked（连同它的两个常量），原样执行。 */
function loadIsBlocked() {
  const start = sitemapSrc.indexOf('const BLOCKED_PREFIXES');
  assert.notEqual(start, -1, 'sitemap.xml.js 里找不到 BLOCKED_PREFIXES');

  const end = sitemapSrc.indexOf('function buildSitemap');
  assert.notEqual(end, -1, 'sitemap.xml.js 里找不到 buildSitemap');

  const helpers = sitemapSrc.slice(start, end);
  // eslint-disable-next-line no-new-func
  return new Function(helpers + '\nreturn isBlocked;')();
}

const isBlocked = loadIsBlocked();

test('子站与非页面路径被挡在 sitemap 之外', function () {
  const mustBlock = [
    '/admin/system',
    '/admin/users',
    '/admin/moderation',
    '/admin/index',
    '/admin/admin-guide',
    '/admin/review',
    '/sandbox/index',
    '/sandbox/search',
    '/sandbox/tutorial',
    '/sandbox/local--files',
    '/search',
    '/search.html',
    '/drafts/x',
    '/api/page',
    '/users/alice',
    '/download/index',
    '/other/x',
    '/review',
  ];
  for (const p of mustBlock) {
    assert.equal(isBlocked(p), true, p + ' 应当被挡住，否则会进 sitemap');
  }
});

test('主站内容页全部放行（不能误伤）', function () {
  const mustAllow = [
    '/',
    '/regions',
    '/entities',
    '/objects',
    '/legends',
    '/documents',
    '/themes',
    '/timeline',
    '/tutorial',
    '/rules',
    '/privacy',
    '/terms',
    '/forum',
    '/home',
    '/old_hub',
    '/trimmed_hub',
    // 前缀相近但不该被误挡
    '/searchable-notes',
  ];
  for (const p of mustAllow) {
    assert.equal(isBlocked(p), false, p + ' 被误挡了');
  }
});

test('教程归属沙盒站：主站 sitemap 不收录，沙盒路径被挡', function () {
  // /tutorial 曾靠主站中间件重写而"看起来存在"，现在重写已撤 ——
  // 主站访问它是 404，sitemap 不该收录一个 404 的地址。
  const src = fs.readFileSync(path.join(SITE, 'functions/sitemap.xml.js'), 'utf8');
  assert.equal(
    /['"]\/tutorial\.html['"]/.test(src),
    false,
    'STATIC_PATHS 里仍有 /tutorial.html',
  );

  // pages 表里的 /sandbox/tutorial.html 属于子站，必须被挡
  assert.equal(isBlocked('/sandbox/tutorial'), true);
});

test('真实 pages.json：子站条目被挡，主站内容页保留', function () {
  const pages = JSON.parse(fs.readFileSync(path.join(SITE, 'json/pages.json'), 'utf8'));

  let blocked = 0;
  let kept = 0;
  for (const p of pages) {
    const canonical = p.path === '/' ? '/' : p.path.replace(/\.html?$/i, '');
    if (isBlocked(canonical)) blocked++;
    else kept++;
  }

  // 统一搜索上线时删掉了 /users.html 与 /admin/users.html 两条索引
  // （用户搜索并入统一搜索页），所以现在是 33 条：该挡 14、保留 19。
  assert.equal(blocked, 14, '挡掉的条数不对，实际 ' + blocked);
  assert.equal(kept, 19, '保留的条数不对，实际 ' + kept);
});

test('sitemap 的过滤与 robots.txt 的 Disallow 覆盖同一批路径', function () {
  // 三处配置（robots.txt / _headers 的 noindex / sitemap 过滤）必须对齐，
  // 否则会出现"邀请抓取但被禁止"或"禁止索引却进 sitemap"。
  const robots = fs.readFileSync(path.join(SITE, 'robots.txt'), 'utf8');
  const disallow = [];
  for (const line of robots.split('\n')) {
    const m = line.match(/^\s*Disallow:\s*(\S+)/i);
    if (m) disallow.push(m[1]);
  }

  // robots 里每一条 Disallow 的前缀，都应当被 isBlocked 覆盖
  for (const pre of disallow) {
    if (pre === '/') continue; // 全站禁止是另一回事
    // Disallow: /search 与 /search.html 都是"这个页面"，按词首判断
    const probe = pre.endsWith('/') ? pre + 'test' : pre;
    assert.equal(isBlocked(probe), true, 'robots 禁止 ' + pre + '，但 sitemap 没挡');
  }
});
