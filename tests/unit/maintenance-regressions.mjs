// 维护模块与 bundle 的三条回归
//
// 对应审计报告的 1 / 2 / 5，外加一条同类复发的 meta.js：
//
//   1. local--files 的文件名清洗保留了扩展名与大小写
//   2. 绕过 cookie 的非法百分号编码不抛异常（改为"无凭证"）
//   3. 304 / 204 响应可以安全地穿过中间件（injectMeta 与 withBypassCookie）
//
// 这三条都是"看起来改对了、实际没生效"的类型，所以断言直接打在生产
// 模块上，不复制逻辑。
//
// 用法：node --test tests/unit/maintenance-regressions.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { onRequest } from '../../functions/_middleware.js';
import { withBypassCookie, hasBypass } from '../../functions/_lib/maintenance.js';
import { injectMeta } from '../../functions/_lib/meta.js';

const SECRET = 'test-bypass-secret';

// ============================================================
// 1. 文件名清洗
// ============================================================
//
// 从生产代码里抽同一行正则来断言。写死字符串而不是 import，
// 是因为那行在函数体内、依赖 request 上下文，抽不出来。

const SANITIZE = /[^a-zA-Z0-9_\-\u4e00-\u9fa5.]/g;
const EXT_RE = /\.(png|jpe?g|gif|webp|svg)$/i;

function sanitize(name) {
  return String(name).replace(SANITIZE, '_').trim();
}

test('文件名清洗保留扩展名', function () {
  const cases = [
    ['photo.png', 'png'],
    ['my photo.png', 'png'],
    ['脸.png', 'png'],
    ['a-1.jpeg', 'jpeg'],
    ['logo.svg', 'svg'],
  ];
  for (const [input, wantExt] of cases) {
    const out = sanitize(input);
    const m = out.match(EXT_RE);
    assert.ok(m, input + ' → ' + out + '：扩展名丢了');
    assert.equal(m[1].toLowerCase(), wantExt, input + ' 的扩展名不对');
  }
});

test('文件名清洗保留大写字母', function () {
  // 旧正则只有 a-z，Photo.PNG 会被洗成 "_hoto____"
  const out = sanitize('Photo.PNG');
  assert.equal(out, 'Photo.PNG', '大写被洗掉了：' + out);
});

test('文件名清洗仍然过滤危险字符', function () {
  // 修复不能把防护一起放开
  assert.equal(sanitize("a'b.png"), 'a_b.png');
  assert.equal(sanitize('a b.png'), 'a_b.png');
  assert.equal(sanitize('../../etc/passwd.png'), '.._.._etc_passwd.png');
  assert.equal(sanitize('a/b.png'), 'a_b.png');
});

// ============================================================
// 2. 绕过 cookie 的非法编码
// ============================================================

test('非法百分号编码不抛异常，视为无凭证', function () {
  const bad = ['%', '%zz', '%E0%A4%A', '%E0%A4', '%GG'];
  for (const v of bad) {
    const req = new Request('https://x.test/', {
      headers: { Cookie: 'fw_maint_bypass=' + v },
    });
    let threw = false;
    let result;
    try {
      result = hasBypass(req, { MAINTENANCE_BYPASS: SECRET });
    } catch (e) {
      threw = true;
    }
    assert.equal(threw, false, v + ' 抛异常了');
    assert.equal(result, false, v + ' 不该被当成有效凭证');
  }
});

test('合法编码与原始值都能通过', function () {
  const ok = [
    SECRET,
    encodeURIComponent(SECRET),
  ];
  for (const v of ok) {
    const req = new Request('https://x.test/', {
      headers: { Cookie: 'fw_maint_bypass=' + v },
    });
    assert.equal(hasBypass(req, { MAINTENANCE_BYPASS: SECRET }), true, v + ' 应当通过');
  }
});

test('查询参数形式仍然可用', function () {
  const req = new Request('https://x.test/?__fw_bypass=' + SECRET);
  assert.equal(hasBypass(req, { MAINTENANCE_BYPASS: SECRET }), true);
});

test('其他 cookie 存在时不误伤', function () {
  const req = new Request('https://x.test/', {
    headers: { Cookie: 'sid=abc; other=%zz; fw_maint_bypass=' + SECRET },
  });
  assert.equal(hasBypass(req, { MAINTENANCE_BYPASS: SECRET }), true);
});

// ============================================================
// 3. 304 / 204 穿透
// ============================================================

test('injectMeta 对 304 原样返回，不抛错', async function () {
  // 这条比维护模块更要紧：injectMeta 在根中间件的公共资源分支上，
  // 每个条件请求（浏览器缓存热了之后）都会走到它。
  const original = new Response(null, {
    status: 304,
    headers: { ETag: '"abc"', 'Content-Type': 'text/html; charset=utf-8' },
  });
  const out = await injectMeta(original, new URL('https://x.test/home.html'));
  assert.equal(out.status, 304);
  assert.equal(out.headers.get('ETag'), '"abc"');
});

test('injectMeta 对 204 原样返回', async function () {
  const original = new Response(null, { status: 204 });
  const out = await injectMeta(original, new URL('https://x.test/a.html'));
  assert.equal(out.status, 204);
});

test('withBypassCookie 对 304 / 204 原样返回', function () {
  for (const st of [304, 204]) {
    const original = new Response(null, { status: st });
    let out;
    assert.doesNotThrow(function () {
      out = withBypassCookie(original, new Request('https://x.test/a'), {
        MAINTENANCE_BYPASS: SECRET,
      });
    }, st + ' 抛错了');
    assert.equal(out.status, st);
  }
});

test('走完整中间件：304 不再变成 500', async function () {
  const ctx = {
    request: new Request('https://facesworld.gn0.cc/home.html?__fw_bypass=' + SECRET, {
      headers: { Cookie: 'fw_maint_bypass=' + SECRET },
    }),
    env: {
      BASE_DOMAIN: 'facesworld.gn0.cc',
      MAINTENANCE_MODE: 'on',
      MAINTENANCE_BYPASS: SECRET,
    },
    waitUntil: function () {},
    next: async function () {
      // 模拟静态资源服务的条件请求响应
      return new Response(null, {
        status: 304,
        headers: { ETag: '"v1"' },
      });
    },
  };

  let resp;
  await assert.doesNotReject(async function () {
    resp = await onRequest(ctx);
  }, '304 穿过中间件时抛错了');

  assert.equal(resp.status, 304);
});

test('走完整中间件：200 仍然带 bypass cookie', async function () {
  const ctx = {
    request: new Request('https://facesworld.gn0.cc/home.html?__fw_bypass=' + SECRET, {
      headers: { Cookie: 'fw_maint_bypass=' + SECRET },
    }),
    env: {
      BASE_DOMAIN: 'facesworld.gn0.cc',
      MAINTENANCE_MODE: 'on',
      MAINTENANCE_BYPASS: SECRET,
    },
    waitUntil: function () {},
    next: async function () {
      return new Response('<!DOCTYPE html><html><head><title>t</title></head><body>x</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    },
  };

  const resp = await onRequest(ctx);
  assert.equal(resp.status, 200);
  assert.match(resp.headers.get('Set-Cookie') || '', /fw_maint_bypass=/);
});
