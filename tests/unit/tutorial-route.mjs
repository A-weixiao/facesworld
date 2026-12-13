// 创作者教程只在沙盒站
//
// 历史：主站曾把 /tutorial 重写到 sandbox/tutorial.html，还要手动掰
// canonical（否则指向被 robots 禁止的 /sandbox/tutorial）。
//
// 2026-12-12 撤掉这个重写 —— 教程归属沙盒站，主站没有就是没有，
// 走正常的 404。这个测试守的是"别再把重写加回来"。

import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { onRequest } from '../../functions/_middleware.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');

function makeContext(url) {
  const state = { requestedPath: null };
  return {
    request: new Request(url),
    env: { BASE_DOMAIN: 'facesworld.gn0.cc', MAINTENANCE_MODE: 'off' },
    waitUntil() {},
    get requestedPath() {
      return state.requestedPath;
    },
    next: async function (req) {
      const target = req instanceof Request ? new URL(req.url).pathname : new URL(url).pathname;
      state.requestedPath = target;
      // 简化静态服务：只有沙盒站的教程存在。
      //
      // 注意 Pages 的去后缀行为：子站重写会把 /tutorial 变成
      // /sandbox/tutorial（不带 .html），静态服务随后去找同名的 .html 文件。
      // 所以这里两种形态都要认。
      if (target === '/sandbox/tutorial.html' || target === '/sandbox/tutorial') {
        return new Response(
          '<!DOCTYPE html><html><head><title>创作者教程</title></head><body>tutorial</body></html>',
          { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
        );
      }
      return new Response('not found', {
        status: 404,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    },
  };
}

test('教程文件留在沙盒站', function () {
  assert.equal(
    fs.existsSync(path.join(SITE, 'sandbox', 'tutorial.html')),
    true,
    'should exist: sandbox/tutorial.html',
  );
  assert.equal(
    fs.existsSync(path.join(SITE, 'tutorial.html')),
    false,
    '主站根目录不该有教程（教程归属沙盒站）',
  );
});

test('中间件不再重写 /tutorial', function () {
  const src = fs.readFileSync(path.join(SITE, 'functions', '_middleware.js'), 'utf8');
  assert.equal(/path === '\/tutorial'/.test(src), false, '仍然有 /tutorial 特判');
  assert.equal(
    /sub\.pathname = '\/sandbox\/tutorial\.html'/.test(src),
    false,
    '仍然有指向 sandbox 的重写',
  );
});

test('主站 /tutorial 走正常 404（不重写）', async function () {
  for (const p of ['/tutorial', '/tutorial.html', '/tutorial/']) {
    const ctx = makeContext('https://facesworld.gn0.cc' + p);
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 404, p + ' 应当 404，实际 ' + resp.status);
    assert.equal(
      ctx.requestedPath,
      p,
      p + ' 不该被改写到别的路径，实际 ' + ctx.requestedPath,
    );
  }
});

test('沙盒站上的教程仍可访问', async function () {
  // 沙盒域下 /tutorial 会被重写到 /sandbox/tutorial.html
  const ctx = makeContext('https://sandbox.facesworld.gn0.cc/tutorial');
  const resp = await onRequest(ctx);
  assert.equal(resp.status, 200, '沙盒站 /tutorial 应当可达，实际 ' + resp.status);
});

test('主站 sitemap 不再收录 /tutorial', function () {
  const src = fs.readFileSync(path.join(SITE, 'functions', 'sitemap.xml.js'), 'utf8');
  assert.equal(/['"]\/tutorial\.html['"]/.test(src), false, 'sitemap 仍收录了主站 /tutorial');
});

test('新用户欢迎消息指向沙盒子站', function () {
  const src = fs.readFileSync(path.join(SITE, 'functions/api/account/register.js'), 'utf8');
  // 消息在主站域渲染，必须写跨站绝对地址
  assert.ok(
    /sandbox\.'\s*\+\s*\(\(env && env\.BASE_DOMAIN\)/.test(src),
    '欢迎消息里的教程链接应拼沙盒子站域名',
  );
  assert.equal(
    /\[创作者教程\]\(\/tutorial\)/.test(src),
    false,
    '仍写相对 /tutorial —— 在主站域下是 404',
  );
});
