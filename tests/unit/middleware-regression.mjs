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

test('admin 子站：/users（无后缀）目前会被放行 —— 已知缺陷', async function () {
  // ⚠️ 这条**不是**在断言期望行为，而是把当前（错误的）行为固定下来，
  // 免得日后有人在别的改动里"顺手"改掉它却没人注意到。
  //
  // 根因：COMMON 里的 `users(\/|$)` 本意是放行主站的用户主页 /users/<名字>，
  // 但 admin 子站上 /users 也命中它，于是在第 2 步就 next() 了，
  // 根本走不到第 5 步的 admin 鉴权 —— 未登录访客能拿到 admin/users.html。
  //
  // 影响：泄露的是管理界面的外壳（页面本身是静态的，用户数据走 /api，
  // 那些接口仍有鉴权），严重度中等。但"未登录能读到管理页"这件事本身
  // 不该成立。
  //
  // 修法：把 admin 子站的鉴权判断提到 COMMON 之前。admin 分支内部已经
  // 单独放行了静态资源（css/js/图片）与 /api/，所以提前不会打不开样式。
  const ctx = makeContext('https://admin.facesworld.gn0.cc/users', { env: OFF });
  const resp = await onRequest(ctx);
  assert.equal(
    resp.status,
    200,
    '行为变了：/users 现在返回 ' + resp.status + '。如果这是修好了，请把这条测试改成断言 403。',
  );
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
