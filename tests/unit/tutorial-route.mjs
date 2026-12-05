// /tutorial 在主站可达
//
// 四个入口都指向 /tutorial，而文件在 sandbox/tutorial.html。
// 主站直接把 /tutorial 重写过去，避免"新用户点侧栏第一条就 404"。

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { onRequest } from '../../functions/_middleware.js';

function makeContext(url) {
  const state = { requestedPath: null };
  return {
    request: new Request(url),
    env: { BASE_DOMAIN: 'facesworld.gn0.cc', MAINTENANCE_MODE: 'off' },
    waitUntil: function () {},
    get requestedPath() {
      return state.requestedPath;
    },
    next: async function (req) {
      const target = req instanceof Request ? new URL(req.url).pathname : new URL(url).pathname;
      state.requestedPath = target;
      // 简化：Page 的静态服务对存在的文件给 200，不存在给 404
      const exists = target === '/sandbox/tutorial.html';
      if (!exists) {
        return new Response('not found', { status: 404, headers: { 'Content-Type': 'text/html' } });
      }
      return new Response(
        '<!DOCTYPE html><html><head><title>创作者教程</title></head><body>tutorial</body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      );
    },
  };
}

test('主站 /tutorial 重写到 sandbox/tutorial.html', async function () {
  const ctx = makeContext('https://facesworld.gn0.cc/tutorial');
  const resp = await onRequest(ctx);
  assert.equal(resp.status, 200, '/tutorial 应当可达，实际 ' + resp.status);
});

test('/tutorial.html 与 /tutorial/ 同样可达', async function () {
  for (const p of ['/tutorial.html', '/tutorial/']) {
    const ctx = makeContext('https://facesworld.gn0.cc' + p);
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 200, p + ' 应当可达，实际 ' + resp.status);
  }
});

test('重写后仍然注入 meta（canonical / og）', async function () {
  const ctx = makeContext('https://facesworld.gn0.cc/tutorial');
  const resp = await onRequest(ctx);
  const html = await resp.text();
  // injectMeta 会插入 og: 或 canonical 之一
  assert.match(html, /og:|canonical/, '重写后的页面没有注入 meta');
});

test('canonical 指向 /tutorial，不是重写后的 /sandbox/tutorial', async function () {
  // ⚠️ 这条是本文件里最要紧的一条。
  //
  // 修之前：injectMeta 收到的是重写后的 URL，于是生成
  //   <link rel="canonical" href="https://…/sandbox/tutorial">
  // 而 robots.txt 写着 `Disallow: /sandbox/`。Google 的规则是
  // "canonical 指向被 disallow 的地址时忽略它" —— 这个页面于是没有任何
  // 有效 canonical，与 /sandbox/tutorial 构成重复内容。
  //
  // 而 /tutorial 是 sitemap 里的入口、也是创作者教程唯一的主站地址。
  const ctx = makeContext('https://facesworld.gn0.cc/tutorial');
  const resp = await onRequest(ctx);
  const html = await resp.text();

  const m = html.match(/<link rel="canonical" href="([^"]+)"/);
  assert.ok(m, '没有 canonical 标签');

  assert.equal(m[1], 'https://facesworld.gn0.cc/tutorial', 'canonical 不对：' + m[1]);
  assert.equal(
    /sandbox/.test(m[1]),
    false,
    'canonical 落在了 /sandbox/ 下，而 robots.txt 禁止抓取该前缀',
  );
});

test('/tutorial.html 与 /tutorial/ 的 canonical 也归一到 /tutorial', async function () {
  for (const p of ['/tutorial.html', '/tutorial/']) {
    const ctx = makeContext('https://facesworld.gn0.cc' + p);
    const resp = await onRequest(ctx);
    const html = await resp.text();
    const m = html.match(/<link rel="canonical" href="([^"]+)"/);
    assert.ok(m, p + ' 没有 canonical');
    assert.equal(m[1], 'https://facesworld.gn0.cc/tutorial', p + ' 的 canonical 是 ' + m[1]);
  }
});

test('sandbox 子站上的 /tutorial 不受影响', async function () {
  // 沙盒子站自己就有 /sandbox/tutorial.html，走的是普通路径
  const ctx = makeContext('https://sandbox.facesworld.gn0.cc/sandbox/tutorial.html');
  const resp = await onRequest(ctx);
  assert.equal(resp.status, 200);
});

test('其他未知路径仍然是 404（重写不能变成万能兜底）', async function () {
  const ctx = makeContext('https://facesworld.gn0.cc/nonexistent-page');
  const resp = await onRequest(ctx);
  assert.equal(resp.status, 404, '未知路径被错误地返回了 ' + resp.status);
});
