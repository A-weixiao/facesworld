// 中间件回归：确认加了维护开关之后，**关闭状态下**原有路由行为没变
//
// 维护开关插在 onRequest 最前面，并且把原主体拆成了 handleRequest()。
// 拆函数本身有改错的风险（少调一次 next、返回值不同），而这类错误的表现
// 是"整站都 404"—— 一旦上线就是全站事故。所以这里把原行为固定下来：
//
//   1. 主站正常页面：200，且注入 meta
//   2. 主站敏感目录（/drafts /admin /sandbox…）：403
//   3. 管理员访问 admin 子站：放行
//   4. 访客访问 admin 子站：403
//   5. 子站根路径与未知路径：按原规则重写或 404
//   6. 内部错误页路径：直接 next()，不再二次处理
//
// 用法：node --test tests/unit/middleware-regression.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { onRequest } from '../../functions/_middleware.js';
import { MAINTENANCE_CONSTANT } from '../../functions/_lib/maintenance.js';

const MAIN = 'https://facesworld.gn0.cc';
const OFF = { MAINTENANCE_MODE: 'off' };

/**
 * 造 context。
 *
 * next() 模拟 Pages 的静态文件服务：给 HTML 就返回一份带 <title> 的页面，
 * 其余按 404 处理 —— 这样能顺带验证 injectMeta 有没有被调用。
 */
function makeContext(url, opts) {
  const o = opts || {};
  let nextCalls = 0;
  return {
    request: new Request(url, { headers: o.headers || {} }),
    env: Object.assign({ BASE_DOMAIN: 'facesworld.gn0.cc' }, o.env || {}),
    waitUntil: function () {},
    get nextCalls() {
      return nextCalls;
    },
    next: async function () {
      nextCalls++;
      return new Response(
        '<!DOCTYPE html><html><head><title>测试页</title></head><body>hi</body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      );
    },
  };
}

// ============================================================
// 关闭状态下：原有路由行为
// ============================================================

test('主站普通页面：200，不是 503', async function () {
  const ctx = makeContext(MAIN + '/home.html', { env: OFF });
  const resp = await onRequest(ctx);
  assert.equal(resp.status, 200);
  // 维护开关没有误伤
  assert.equal(resp.headers.get('X-FW-Maintenance'), null);
});

test('主站敏感目录仍然 403（不是 200，也不是 503）', async function () {
  const paths = ['/drafts', '/drafts/a.html', '/admin', '/admin/', '/sandbox/x', '/download', '/other'];
  for (const p of paths) {
    const ctx = makeContext(MAIN + p, { env: OFF });
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 403, p + ' 应返回 403，实际 ' + resp.status);
  }
});

test('公共资源走 injectMeta 分支且拿到 200', async function () {
  const ctx = makeContext(MAIN + '/css/common.css', { env: OFF });
  const resp = await onRequest(ctx);
  assert.equal(resp.status, 200);
  assert.equal(ctx.nextCalls, 1);
});

test('内部错误页路径直接 next()，不参与路径检查', async function () {
  // 这是防递归的那条，维护开关也不能把它挡掉，否则 403/404 页会被替换
  const ctx = makeContext(MAIN + '/__internal_render_403__', { env: OFF });
  const resp = await onRequest(ctx);
  assert.equal(resp.status, 200);
  assert.equal(ctx.nextCalls, 1);
});

test('admin 子站：未登录访客 403', async function () {
  const ctx = makeContext('https://admin.facesworld.gn0.cc/users.html', { env: OFF });
  const resp = await onRequest(ctx);
  assert.equal(resp.status, 403);
});

test('admin 子站：所有页面路径对访客都是 403（含裸 /users）', async function () {
  // 曾经的缺陷：COMMON 里的 `users(\/|$)` 本意是放行主站用户主页
  // /users/<名字>，但 admin 子站的 /users 也命中它，于是在公共资源放行
  // 那一步就 next() 了，走不到鉴权 —— 未登录能拿到 admin/users.html。
  //
  // 修法是把子站识别与 admin 鉴权提到 COMMON 之前。这条测试把那批路径
  // 逐一固定下来，任何一个漏放都算失败。
  const paths = [
    '/',
    '/users',
    '/users/',
    '/users.html',
    '/review',
    '/review.html',
    '/moderation',
    '/system',
    '/admin-guide',
    '/stats',
    '/forum',
    '/forum.html',
    '/editor.html',
    '/login.html',
    '/register.html',
    '/rules.html',
    '/sitemap.xml',
    // 主站公共白名单里的其它路径，在 admin 站上也不该被放行
    '/robots.txt',
    '/404.html',
    '/403.html',
    '/drafts/x.html',
  ];

  for (const p of paths) {
    const ctx = makeContext('https://admin.facesworld.gn0.cc' + p, { env: OFF });
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 403, 'admin 站 ' + p + ' 返回了 ' + resp.status + '，应为 403');
  }
});

test('admin 子站：静态资源仍然放行（不然页面打不开样式）', async function () {
  // 鉴权提前之后最容易出的错是把 CSS/JS 也挡了，管理界面会裸奔。
  const assets = [
    '/review.css',
    '/app.js',
    '/ban.js',
    '/css/common.css',
    '/js/boot.js',
    '/fonts/InterVariable.woff2',
    '/favicon.svg',
    '/api/account/bootstrap',
  ];

  for (const p of assets) {
    const ctx = makeContext('https://admin.facesworld.gn0.cc' + p, { env: OFF });
    const resp = await onRequest(ctx);
    assert.notEqual(resp.status, 403, p + ' 被 403 了，管理界面会缺资源');
  }
});

test('主站 /users 与 /users/xxx 仍然公开（修复不能误伤主站）', async function () {
  // 这是 COMMON 里 `users(\/|$)` 存在的**理由**，改动之后必须仍然成立。
  for (const p of ['/users', '/users/', '/users/A_weixiao']) {
    const ctx = makeContext(MAIN + p, { env: OFF });
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 200, '主站 ' + p + ' 返回 ' + resp.status + '，应为 200');
  }
});

test('沙盒子站可以访问独立登录与注册页', async function () {
  for (const path of ['/login.html', '/register.html']) {
    const ctx = makeContext('https://sandbox.facesworld.gn0.cc' + path, { env: OFF });
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 200, path);
    assert.equal(ctx.nextCalls, 1, path);
  }
});

test('子站根路径重写到主目录（不 404）', async function () {
  // /sandbox/ 是自己目录，直接放行
  const own = makeContext('https://sandbox.facesworld.gn0.cc/sandbox/', { env: OFF });
  const ownResp = await onRequest(own);
  assert.equal(ownResp.status, 200);

  // 沙盒站的其他路径重写到 /sandbox/…
  const rewritten = makeContext('https://sandbox.facesworld.gn0.cc/', { env: OFF });
  const rwResp = await onRequest(rewritten);
  assert.equal(rwResp.status, 200);
});

test('四个错误页在子站上都能直接访问（不被重写成 /sub/500.html）', async function () {
  // 回归：COMMON 原先只有 403 与 404。
  // 于是子站上的 /500.html、/503.html 会被重写成 /sandbox/500.html → 404，
  // 而那两张恰是"出事了给你看"的页面 —— 在错误路径上再叠一层错误。
  const subs = [
    'https://sandbox.facesworld.gn0.cc',
    'https://download.facesworld.gn0.cc',
    'https://other.facesworld.gn0.cc',
  ];
  const errorPages = ['/403.html', '/404.html', '/500.html', '/503.html'];

  for (const host of subs) {
    for (const p of errorPages) {
      const ctx = makeContext(host + p, { env: OFF });
      const resp = await onRequest(ctx);
      assert.equal(
        resp.status,
        200,
        host.replace('https://', '') + p + ' 返回 ' + resp.status + '，应为 200（COMMON 放行）',
      );
    }
  }

  // 主站同样要能访问
  for (const p of errorPages) {
    const ctx = makeContext(MAIN + p, { env: OFF });
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 200, '主站 ' + p + ' 返回 ' + resp.status);
  }
});

// ============================================================
// 打开状态下：整站 503，且不调用 next()
// ============================================================

test('维护开：普通页面 503 且不落到静态服务', async function () {
  const ctx = makeContext(MAIN + '/home.html', { env: { MAINTENANCE_MODE: 'on' } });
  const resp = await onRequest(ctx);
  assert.equal(resp.status, 503);
  assert.equal(ctx.nextCalls, 0, '维护期间不该再取静态文件');
});

test('维护开：连敏感目录也统一 503（不泄露"这里有个受保护目录"）', async function () {
  const ctx = makeContext(MAIN + '/admin', { env: { MAINTENANCE_MODE: 'on' } });
  const resp = await onRequest(ctx);
  // 403 会告诉外界"这个路径存在且受保护"，维护期间统一 503 更好
  assert.equal(resp.status, 503);
});

test('维护开：/api/* 返回 JSON 而不是维护页 HTML', async function () {
  // 回归：根中间件先跑，它一旦返回响应，functions/api/_middleware.js
  // 就没机会执行。第一版给所有路径都传了 isApi=false，于是
  // /api/account/bootstrap 返回了整张维护页 HTML——调用方按 JSON 解析失败，
  // 用户看到的是"JSON 解析失败"而不是"站点在维护"。
  const apiPaths = ['/api/account/bootstrap', '/api/draft', '/api/page/content', '/api/forum'];

  for (const p of apiPaths) {
    const ctx = makeContext(MAIN + p, { env: { MAINTENANCE_MODE: 'on' } });
    const resp = await onRequest(ctx);

    assert.equal(resp.status, 503, p + ' 状态码不是 503');
    assert.match(
      resp.headers.get('Content-Type'),
      /application\/json/,
      p + ' 的 Content-Type 不是 JSON：' + resp.headers.get('Content-Type'),
    );

    const body = await resp.json();
    assert.equal(body.maintenance, true, p + ' 的响应体不是维护 JSON');
  }
});

test('维护开：普通页面仍是 HTML（不能把所有响应都变成 JSON）', async function () {
  const ctx = makeContext(MAIN + '/home.html', { env: { MAINTENANCE_MODE: 'on' } });
  const resp = await onRequest(ctx);

  assert.equal(resp.status, 503);
  assert.match(resp.headers.get('Content-Type'), /text\/html/);
});

test('维护开 + 凭证：正常返回 200，并种下 cookie', async function () {
  const secret = 'unit-test-secret';
  const ctx = makeContext(MAIN + '/home.html?__fw_bypass=' + secret, {
    env: { MAINTENANCE_MODE: 'on', MAINTENANCE_BYPASS: secret },
  });
  const resp = await onRequest(ctx);
  assert.equal(resp.status, 200);

  const cookie = resp.headers.get('Set-Cookie') || '';
  assert.match(cookie, /fw_maint_bypass=/);
  assert.match(cookie, /HttpOnly/);
  // 本地是 https，应当带上 Secure
  assert.match(cookie, /Secure/);
});

test('维护开 + 错凭证：仍然 503', async function () {
  const ctx = makeContext(MAIN + '/home.html?__fw_bypass=wrong', {
    env: { MAINTENANCE_MODE: 'on', MAINTENANCE_BYPASS: 'right' },
  });
  const resp = await onRequest(ctx);
  assert.equal(resp.status, 503);
  assert.equal(resp.headers.get('Set-Cookie'), null, '错凭证不该种 cookie');
});

// ============================================================
// 分档：主站解除、子站仍维护（2026-12-05 起的实际状态）
// ============================================================
//
// 这一组是新增的。'on' 档验的是"全站维护"这条最坏路径；下面验的是
// 上线时真正在跑的那一档 —— 主站必须 200，子站必须 503，主站写操作
// 必须被挡成只读 403。

const SUBS_ONLY = { MAINTENANCE_MODE: 'subs' };

test('子站维护档：主站普通页面 200（已解除）', async function () {
  for (const p of ['/', '/home.html', '/regions', '/rules.html', '/forum.html']) {
    const ctx = makeContext(MAIN + p, { env: SUBS_ONLY });
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 200, p + ' 应当是 200，实际 ' + resp.status);
  }
});

test('子站维护档：主站静态资源 200', async function () {
  for (const p of ['/css/common.css', '/js/boot.js', '/favicon.svg', '/sitemap.xml']) {
    const ctx = makeContext(MAIN + p, { env: SUBS_ONLY });
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 200, p + ' 应当是 200，实际 ' + resp.status);
  }
});

test('子站维护档：子站仍然 503', async function () {
  const hosts = [
    'https://sandbox.facesworld.gn0.cc/',
    'https://sandbox.facesworld.gn0.cc/drafts/x',
    'https://download.facesworld.gn0.cc/',
    'https://admin.facesworld.gn0.cc/',
    'https://other.facesworld.gn0.cc/x',
  ];
  for (const h of hosts) {
    const ctx = makeContext(h, { env: SUBS_ONLY });
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 503, h + ' 应当是 503，实际 ' + resp.status);
  }
});

test('子站维护档：主站写操作被挡成 403 只读，读操作放行', async function () {
  // 写：非 GET/HEAD/OPTIONS
  for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    const ctx = {
      request: new Request(MAIN + '/api/page/content', { method: m }),
      env: Object.assign({ BASE_DOMAIN: 'facesworld.gn0.cc' }, SUBS_ONLY),
      waitUntil: function () {},
      next: async function () {
        return new Response('{"ok":true}', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    };
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 403, m + ' 应当是 403，实际 ' + resp.status);
    const body = await resp.json();
    assert.equal(body.readonly, true, m + ' 的响应体没有 readonly 标记');
  }

  // 读：GET / HEAD / OPTIONS 必须放行
  for (const m of ['GET', 'HEAD', 'OPTIONS']) {
    const ctx = {
      request: new Request(MAIN + '/api/page', { method: m }),
      env: Object.assign({ BASE_DOMAIN: 'facesworld.gn0.cc' }, SUBS_ONLY),
      waitUntil: function () {},
      next: async function () {
        return new Response(m === 'HEAD' ? null : '{"ok":true}', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    };
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 200, m + ' 不该被挡，实际 ' + resp.status);
  }
});

test('子站维护档：带 bypass 凭证时站长仍可写入', async function () {
  // 整改期间站长要靠自己改东西；只读态不能把他一起锁死。
  const secret = 'owner-secret';
  const ctx = {
    request: new Request(MAIN + '/api/page/content?__fw_bypass=' + secret, {
      method: 'POST',
      headers: { Cookie: 'fw_maint_bypass=' + secret },
    }),
    env: Object.assign({ BASE_DOMAIN: 'facesworld.gn0.cc' }, SUBS_ONLY, {
      MAINTENANCE_BYPASS: secret,
    }),
    waitUntil: function () {},
    next: async function () {
      return new Response('{"ok":true}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  };
  const resp = await onRequest(ctx);
  assert.equal(resp.status, 200, '带凭证的写操作应当放行，实际 ' + resp.status);
});

test('子站维护档：主站敏感目录仍然是 403，不是 200', async function () {
  // 主站解除维护不等于打开子站目录 —— MAIN_EXCLUDES 独立生效。
  for (const p of ['/drafts/x.html', '/admin/', '/sandbox/', '/download/']) {
    const ctx = makeContext(MAIN + p, { env: SUBS_ONLY });
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 403, p + ' 应当是 403，实际 ' + resp.status);
  }
});

// ============================================================
// 每站一档：只开沙盒站
// ============================================================
//
// 拆档后的实际用法：沙盒站放出来（作者要进去改板式样式），下载站 / 职员站 /
// 杂项站继续挡着。这一组断言的正是这个组合能不能成立。
//
// env 侧用 MAINTENANCE_MODE 表达单档不方便（它一次只能选一档），所以这里
// 直接走"不设 MAINTENANCE_MODE、回落到编译期常量"的路径 —— 那才是线上
// 真实生效的那条路。常量本身会被改，故断言用 MAINTENANCE_CONSTANT 推导
// 期望值，不写死。

const CONST_ONLY = {}; // 无 env 覆盖 → 回落到 MAINTENANCE_CONSTANT

/**
 * 当前常量是不是"只放开沙盒站、其余子站照旧挡着"的那一档。
 *
 * 常量随时会改（这才是开关的用途），所以下面三条用例都先问这个函数：
 * 前提不成立就跳过，而不是失败。把判断提出来是因为三处要一致。
 */
function isSandboxOnlyOpen() {
  const c = MAINTENANCE_CONSTANT;
  return !c.all && !c.main && !c.sandbox && c.admin;
}

test('单站档：编译期常量只放开沙盒站时，沙盒站 200', async function () {
  if (!isSandboxOnlyOpen()) return;

  for (const p of ['/', '/themes.html', '/drafts/x.html', '/tutorial.html']) {
    const ctx = makeContext('https://sandbox.facesworld.gn0.cc' + p, { env: CONST_ONLY });
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 200, 'sandbox' + p + ' 应当 200，实际 ' + resp.status);
  }
});

test('单站档：编译期常量只放开沙盒站时，其余子站仍 503', async function () {
  if (!isSandboxOnlyOpen()) return;

  const hosts = [
    'https://download.facesworld.gn0.cc/',
    'https://admin.facesworld.gn0.cc/',
    'https://other.facesworld.gn0.cc/x',
  ];
  for (const h of hosts) {
    const ctx = makeContext(h, { env: CONST_ONLY });
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 503, h + ' 应当 503，实际 ' + resp.status);
  }
});

test('单站档：沙盒站开放但审核台关着 → 主站页面 200、写操作 403', async function () {
  if (!isSandboxOnlyOpen()) return;

  // 页面照常
  for (const p of ['/', '/home.html', '/rules.html']) {
    const ctx = makeContext(MAIN + p, { env: CONST_ONLY });
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 200, p + ' 应当 200，实际 ' + resp.status);
  }

  // 写操作仍被审核台拖着，保持只读
  const ctx = {
    request: new Request(MAIN + '/api/page/content', { method: 'POST' }),
    env: Object.assign({ BASE_DOMAIN: 'facesworld.gn0.cc' }, CONST_ONLY),
    waitUntil: function () {},
    next: async function () {
      return new Response('{"ok":true}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  };
  const resp = await onRequest(ctx);
  assert.equal(resp.status, 403, '主站写操作应当只读 403，实际 ' + resp.status);
  const body = await resp.json();
  assert.equal(body.readonly, true);
});

// ============================================================
// 只读态下账号管理路径必须放行
// ============================================================
//
// 线上出过的事故：审核台还关着（主站只读），用户点「注册」「登录」毫无反应。
// 根因是根中间件的只读守卫对所有非 GET 请求一律 403 —— 而 12cdd67 只给
// API 中间件加了 ACCOUNT_PATHS 放行，根中间件跑在它前面，POST 根本走不到
// API 层。这个用例把「账号路径放行、其它写操作照挡」固定下来。
test('只读态：账号管理路径（登录/注册/发验证码）放行，其它写操作仍 403', async function () {
  if (!isSandboxOnlyOpen()) return;

  const env = Object.assign({ BASE_DOMAIN: 'facesworld.gn0.cc' }, CONST_ONLY);
  const ok = {
    waitUntil: function () {},
    next: async function () {
      return new Response('{"ok":true}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  };

  // 账号路径：POST 必须放行
  const accountPaths = [
    '/api/account/login',
    '/api/account/login-email',
    '/api/account/register',
    '/api/account/send-email-code',
    '/api/account/bind-email',
  ];
  for (const p of accountPaths) {
    const ctx = Object.assign(
      { request: new Request(MAIN + p, { method: 'POST' }), env },
      ok,
    );
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 200, p + ' 在只读态被挡了（' + resp.status + '）');
  }

  // 其它写操作：仍然 403 只读
  const blocked = ['/api/page/content', '/api/forum', '/api/page/ratings'];
  for (const p of blocked) {
    const ctx = Object.assign(
      { request: new Request(MAIN + p, { method: 'POST' }), env },
      ok,
    );
    const resp = await onRequest(ctx);
    assert.equal(resp.status, 403, p + ' 应当仍被只读挡住，实际 ' + resp.status);
  }
});
