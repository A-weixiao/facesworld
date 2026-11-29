// 上游错误不泄露内部细节
//
// 这些 Error 的 message 会经 api/* 的 catch 原样回给客户端（全仓 99 处
// `error: e.message`）。GitHub 的响应体里有仓库名、路径、ref、权限提示；
// D1 的错误里有表名列名。这条测试把"外部看不到"钉住。

import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');

// ============================================================
// 1. github.js 不再把响应体拼进 message
// ============================================================

test('github.js 的 throw 不再拼上游响应体', function () {
  const src = fs.readFileSync(path.join(SITE, 'functions', '_lib', 'github.js'), 'utf8');

  // 这些是"把 body/text 直接拼进 message"的旧写法，必须全部消失
  const banned = [
    "+ ' ' + text",
    '+ r422.body',
    "+ '失败：' + res.status + ' ' + text",
  ];

  for (const pat of banned) {
    assert.equal(
      src.indexOf(pat),
      -1,
      'github.js 里还有把上游响应体拼进 message 的写法：' + pat,
    );
  }
});

test('github.js 用统一的错误构造，且带 status / detail', function () {
  const src = fs.readFileSync(path.join(SITE, 'functions', '_lib', 'github.js'), 'utf8');

  assert.match(src, /function upstreamError\(/, '缺少 upstreamError 定义');
  // message 里只能有"做什么 + 路径 + 状态码"
  assert.match(
    src,
    /new Error\(what \+ ' ' \+ path \+ ' 失败（HTTP ' \+ status \+ '）'\)/,
    'message 的形态不对，可能又把响应体拼进去了',
  );
  // 响应体进 detail，由日志消费
  assert.match(src, /err\.detail = detail/);
});

test('github.js 仍然抛出 ConflictError（这条要原样给用户看）', function () {
  const src = fs.readFileSync(path.join(SITE, 'functions', '_lib', 'github.js'), 'utf8');
  assert.match(src, /throw new ConflictError\(path\)/);
  // ConflictError 的文案是给用户看的，不该被改成通用文案
  assert.match(src, /super\('文件已被他人修改：' \+ path\)/);
});

// ============================================================
// 2. 模拟一次写失败，检查对外文案
// ============================================================

test('写失败的对外文案不含仓库细节', async function () {
  // 用最小的模拟：替换 global fetch，让 Contents API 返回带敏感信息的 422
  const origFetch = globalThis.fetch;
  const SENSITIVE = JSON.stringify({
    message: 'Invalid request',
    documentation_url: 'https://docs.github.com/rest',
    errors: [{ resource: 'Content', field: 'sha', code: 'missing' }],
    repository: 'A-weixiao/facesworld',
  });

  globalThis.fetch = async function () {
    return new Response(SENSITIVE, {
      status: 422,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    // 动态 import 保证拿到当前模块（token 缓存无影响，这里在取 token 阶段就会失败）
    const mod = await import('../../functions/_lib/github.js');

    let caught = null;
    try {
      // 用一个不存在的环境触发：getInstallationToken 会走 fetch
      await mod.writeFile({ GITHUB_APP_ID: '1', GITHUB_PRIVATE_KEY: 'x' }, 'x.html', 'a', 'm');
    } catch (e) {
      caught = e;
    }

    assert.ok(caught, '应当抛错');

    // 对外可见的 message 里不能出现这些
    const msg = String(caught.message || '');
    const leaks = ['A-weixiao', 'facesworld', 'documentation_url', 'repository', 'Invalid request'];
    for (const l of leaks) {
      assert.equal(
        msg.indexOf(l),
        -1,
        '错误文案泄露了 "' + l + '"：' + msg,
      );
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});
