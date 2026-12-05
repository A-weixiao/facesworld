// 维护开关（503）自测
//
// 不连线上站点：直接用 node 跑 functions 里的中间件，喂假的 context。
// 目的是验五件事：
//   1. 打开时对应站点（含子站、API、静态资源）都返回 503
//   2. 关闭时行为与改动前完全一致（不能把正常访问挡掉）
//   3. 绕过凭证只在配了 env.MAINTENANCE_BYPASS 时才有效，且带对了才放行
//   4. 维护页不会把用户可控的 URL 拼进 HTML（路径里的尖括号要被转义）
//   5. 分档：主站解除后主站可读、子站仍 503（2026-12-05 起的实际状态）
//
// 用法：node tests/unit/maintenance.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  isMaintenanceOn,
  maintenanceSites,
  isSiteInMaintenance,
  isReadOnlyBecauseSubsMaintenance,
  hasBypass,
  maintenanceResponse,
  maintenanceJson,
  readOnlyResponse,
  renderMaintenancePage,
  maintenanceGate,
  escapeHtml,
  MAINTENANCE_CONSTANT,
} from '../../functions/_lib/maintenance.js';

/** 造一个最小可用的 context：next() 返回固定 200 响应。 */
function makeContext(url, opts) {
  const o = opts || {};
  const request = new Request(url, { headers: o.headers || {} });
  return {
    request: request,
    env: o.env || {},
    waitUntil: function () {},
    next: async function () {
      return new Response('OK-STATIC', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    },
  };
}

const ON = { env: { MAINTENANCE_MODE: 'on' } };
const OFF = { env: { MAINTENANCE_MODE: 'off' } };
// 三档：全站 / 只主站 / 只子站
const ALL_ON = { env: { MAINTENANCE_MODE: 'all' } };
const MAIN_ONLY = { env: { MAINTENANCE_MODE: 'main' } };
const SUBS_ONLY = { env: { MAINTENANCE_MODE: 'subs' } };

// ============================================================
// 开关判定
// ============================================================

test('env 关掉时不受编译期常量影响', function () {
  assert.equal(isMaintenanceOn({ MAINTENANCE_MODE: 'off' }), false);
  assert.equal(isMaintenanceOn({ MAINTENANCE_MODE: 'false' }), false);
  assert.equal(isMaintenanceOn({ MAINTENANCE_MODE: '0' }), false);
  // off 必须把两档都关掉，不能只关主站 —— 否则「关掉全站维护」
  // 在子站还开着时会变成「只关了主站」，与操作者意图相反。
  const s = maintenanceSites({ MAINTENANCE_MODE: 'off' });
  assert.equal(s.all, false);
  assert.equal(s.main, false);
  assert.equal(s.subs, false);
});

test('env 打开时生效', function () {
  assert.equal(isMaintenanceOn({ MAINTENANCE_MODE: 'on' }), true);
  assert.equal(isMaintenanceOn({ MAINTENANCE_MODE: 'true' }), true);
  assert.equal(isMaintenanceOn({ MAINTENANCE_MODE: '1' }), true);
});

// ============================================================
// 分档：主站 / 子站 可以分开开关
// ============================================================

test('三档开关各自只影响对应站点', function () {
  // 'all' = 全站
  assert.equal(isSiteInMaintenance({ MAINTENANCE_MODE: 'all' }, 'main'), true);
  assert.equal(isSiteInMaintenance({ MAINTENANCE_MODE: 'all' }, 'sub'), true);

  // 'main' = 只挡主站，子站照常
  assert.equal(isSiteInMaintenance({ MAINTENANCE_MODE: 'main' }, 'main'), true);
  assert.equal(isSiteInMaintenance({ MAINTENANCE_MODE: 'main' }, 'sub'), false);

  // 'subs' = 只挡子站，主站照常 —— 这就是 2026-12-05 起的实际状态
  assert.equal(isSiteInMaintenance({ MAINTENANCE_MODE: 'subs' }, 'main'), false);
  assert.equal(isSiteInMaintenance({ MAINTENANCE_MODE: 'subs' }, 'sub'), true);

  // 未知站点类型按主站处理（它最终会 404，跟着主站走最直观）
  assert.equal(isSiteInMaintenance({ MAINTENANCE_MODE: 'main' }, 'unknown'), true);
  assert.equal(isSiteInMaintenance({ MAINTENANCE_MODE: 'subs' }, 'unknown'), false);
});

test('未传 siteType 时按主站处理（保守的一侧）', async function () {
  // 把子站误判成主站的后果是该子站在维护期间仍可访问，所以默认值是保守的。
  const sub = makeContext('https://sandbox.facesworld.gn0.cc/x', SUBS_ONLY);
  assert.equal(maintenanceGate(sub, false), null, '未传 siteType 时不该拦');

  const withType = makeContext('https://sandbox.facesworld.gn0.cc/x', SUBS_ONLY);
  const g = maintenanceGate(withType, false, 'sub');
  assert.ok(g && g.response, '传了 sub 就该拦');
});

test('子站维护 + 主站解除 → 主站只读', function () {
  // 只读态的定义：主站可浏览，但写操作被挡
  assert.equal(isReadOnlyBecauseSubsMaintenance({ MAINTENANCE_MODE: 'subs' }, 'main'), true);
  assert.equal(isReadOnlyBecauseSubsMaintenance({ MAINTENANCE_MODE: 'subs' }, 'unknown'), true);
  // 子站自己不在只读语义里 —— 它整个是 503
  assert.equal(isReadOnlyBecauseSubsMaintenance({ MAINTENANCE_MODE: 'subs' }, 'sub'), false);
  // 全站维护时由 503 负责，不需要只读
  assert.equal(isReadOnlyBecauseSubsMaintenance({ MAINTENANCE_MODE: 'all' }, 'main'), false);
  assert.equal(isReadOnlyBecauseSubsMaintenance({ MAINTENANCE_MODE: 'main' }, 'main'), false);
  // 全关时当然不是只读
  assert.equal(isReadOnlyBecauseSubsMaintenance({ MAINTENANCE_MODE: 'off' }, 'main'), false);
});

test('只读态响应是 403，不是 503', async function () {
  // 503 会让爬虫以为整站挂了，而此刻主站页面完全是好的。
  const ctx = makeContext('https://facesworld.gn0.cc/api/forum', SUBS_ONLY);
  const resp = readOnlyResponse(ctx, true);
  assert.equal(resp.status, 403);
  assert.equal(resp.headers.get('Retry-After'), null, '只读态不该发 Retry-After');

  const body = await resp.json();
  assert.equal(body.readonly, true);
  assert.equal(body.subsMaintenance, true);
  assert.match(body.error, /只读|不能修改/);
});

test('只读态的页面说明页也是 403 且自包含', function () {
  const ctx = makeContext('https://facesworld.gn0.cc/some-form', SUBS_ONLY);
  const resp = readOnlyResponse(ctx, false);
  assert.equal(resp.status, 403);
  assert.match(resp.headers.get('Content-Type'), /text\/html/);
  assert.equal(resp.headers.get('X-FW-Maintenance'), 'readonly');
});

test('没有 env 时回落到编译期常量', function () {
  // 这里不能写死 true / false —— 常量本身就是要随时改的（维护开始 / 结束）。
  // 断言的是"回落到了那个常量"，而不是它的当前值。
  assert.deepEqual(maintenanceSites({}), MAINTENANCE_CONSTANT);
  assert.deepEqual(maintenanceSites(undefined), MAINTENANCE_CONSTANT);
  // 空对象与 undefined 的行为必须一致，别一个走默认一个走异常
  assert.deepEqual(maintenanceSites(null), MAINTENANCE_CONSTANT);
});

test('无法识别的值按常量处理，不是"任意非 off 即开"', function () {
  // 后台手滑写成 "yes" / "开" 时，行为必须与不设变量一致，
  // 而不是"因为不是 off，所以就是开"——那会让写错一次就全站挂掉。
  const expected = MAINTENANCE_CONSTANT;
  assert.deepEqual(maintenanceSites({ MAINTENANCE_MODE: 'yes' }), expected);
  assert.deepEqual(maintenanceSites({ MAINTENANCE_MODE: '开' }), expected);
  assert.deepEqual(maintenanceSites({ MAINTENANCE_MODE: '' }), expected);
  assert.equal(isMaintenanceOn({ MAINTENANCE_MODE: 'yes' }), expected.all || expected.main || expected.subs);
});

// ============================================================
// 响应本身
// ============================================================

test('页面响应是 503，且带 Retry-After 与 no-store', async function () {
  const ctx = makeContext('https://facesworld.gn0.cc/drafts/x.html');
  const resp = await maintenanceResponse(ctx);

  assert.equal(resp.status, 503);
  assert.equal(resp.statusText, 'Service Unavailable');
  assert.match(resp.headers.get('Content-Type'), /text\/html/);
  assert.equal(resp.headers.get('Retry-After'), '3600');
  assert.match(resp.headers.get('Cache-Control'), /no-store/);
  assert.match(resp.headers.get('X-Robots-Tag'), /noindex/);
  // 维护页不该被 CDN 缓存后继续显示
  assert.equal(resp.headers.get('Pragma'), 'no-cache');
});

test('维护页一律内联，不依赖站点任何文件', async function () {
  // 这是实测出来的结论，不是设计洁癖。
  //
  // 曾经优先用根目录的 503.html（它引用 common.css / boot.js，很好看），
  // 但维护门挡的是整站，那些 css/js 同样返回 503，浏览器报
  //
  //   Refused to apply style from '/css/common.css' because its MIME type
  //   ('text/html') is not a supported stylesheet MIME type
  //
  // 结果是一张完全没有排版的裸 HTML。所以即使 ASSETS 可用也必须走内联页。
  const STATIC = '<!DOCTYPE html><html><body>' + 'x'.repeat(300) + '静态页</body></html>';
  const ctx = makeContext('https://facesworld.gn0.cc/a', {
    env: {
      MAINTENANCE_MODE: 'on',
      ASSETS: { fetch: async function () { return new Response(STATIC, { status: 200 }); } },
    },
  });

  const resp = await maintenanceResponse(ctx);
  const html = await resp.text();

  assert.equal(resp.status, 503);
  assert.equal(html.indexOf('静态页'), -1, '不该使用 503.html');
  assert.match(html, /<style>/, '应当自带内联样式');
  // 不能引用任何外站/自站文件——它们此刻也是 503
  assert.equal(/<link/i.test(html), false, '不该引用外部样式表');
  assert.equal(/<script/i.test(html), false, '不该引用脚本');
});

test('内联页的 CSP 最紧（它确实不加载任何外部资源）', async function () {
  const ctx = makeContext('https://facesworld.gn0.cc/a', ON);
  const resp = await maintenanceResponse(ctx);
  const csp = resp.headers.get('Content-Security-Policy');

  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /style-src 'unsafe-inline'/);
});

// （旧的「优先用 503.html」两条测试已删除：改成一律内联，
//   原因见上面那条测试的注释。）

test('API 响应是 503 + JSON，而不是 HTML', async function () {
  const resp = maintenanceJson();
  assert.equal(resp.status, 503);
  assert.match(resp.headers.get('Content-Type'), /application\/json/);

  const body = await resp.json();
  assert.equal(body.maintenance, true);
  assert.equal(typeof body.error, 'string');
});

test('维护页不引用任何外部资源', async function () {
  const html = renderMaintenancePage(new Request('https://x.test/a'));
  // 引用了 css/js/字体，整改期间改的正是这些文件，维护页会跟着坏
  assert.equal(/<script/i.test(html), false, '维护页不应有脚本');
  assert.equal(/<link/i.test(html), false, '维护页不应有外部样式');
  assert.equal(/@import/i.test(html), false);
  assert.match(html, /<style>/);
});

test('路径里的 HTML 元字符被转义（XSS）', async function () {
  // 分两层验，因为 Request 会先对 URL 做百分号编码 —— 只测整页会误判成
  // "没转义"（实际上元字符压根没到模板里）。
  //
  // 第一层：转义函数本身。模板是拼字符串的，这层错了就是真 XSS。
  assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(escapeHtml('" onmouseover="x'), '&quot; onmouseover=&quot;x');
  assert.equal(escapeHtml("'"), '&#39;');
  assert.equal(escapeHtml('a & b'), 'a &amp; b');

  // 第二层：整页渲染出来的结果里没有可执行的标签。
  // 用户可控的路径确实会进页面（带 <a href> 的"重新加载"），所以这条要守住。
  const evil = 'https://x.test/"><script>alert(1)</script>';
  const html = renderMaintenancePage(new Request(evil));

  assert.equal(html.indexOf('<script>'), -1, '页面里出现了 script 标签');
  // 路径仍然渲染出来了（用户要知道自己在哪一页），只是做了编码
  assert.match(html, /class="path"/);

  // 另一条路：路径参数里带原始尖括号时也必须被转义。
  // Request 会编码，但服务端也可能从别处拿到未编码的串，所以函数层面守住。
  const direct = escapeHtml('"><img src=x onerror=alert(1)>');
  assert.equal(direct.indexOf('<'), -1, '未转义的 < 会逃出文本节点');
  assert.equal(direct.indexOf('>'), -1);
  assert.equal(direct.indexOf('"'), -1);
  assert.equal(direct.indexOf("'"), -1);
});

// ============================================================
// 绕过凭证
// ============================================================

test('没配 MAINTENANCE_BYPASS 时任何凭证都无效', function () {
  const ctx = makeContext('https://x.test/?__fw_bypass=guess', {
    env: { MAINTENANCE_MODE: 'on' },
    headers: { Cookie: 'fw_maint_bypass=guess' },
  });
  assert.equal(hasBypass(ctx.request, ctx.env), false);
});

test('配了 env 后，查询参数与 cookie 都认', function () {
  const secret = 's3cret-token';
  const byQuery = makeContext('https://x.test/?__fw_bypass=' + secret, {
    env: { MAINTENANCE_BYPASS: secret },
  });
  assert.equal(hasBypass(byQuery.request, byQuery.env), true);

  const byCookie = makeContext('https://x.test/', {
    env: { MAINTENANCE_BYPASS: secret },
    headers: { Cookie: 'other=1; fw_maint_bypass=' + secret },
  });
  assert.equal(hasBypass(byCookie.request, byCookie.env), true);
});

test('凭证不对时不放行', function () {
  const secret = 's3cret-token';
  const wrong = makeContext('https://x.test/?__fw_bypass=nope', {
    env: { MAINTENANCE_BYPASS: secret },
  });
  assert.equal(hasBypass(wrong.request, wrong.env), false);

  const empty = makeContext('https://x.test/?__fw_bypass=', {
    env: { MAINTENANCE_BYPASS: secret },
  });
  assert.equal(hasBypass(empty.request, empty.env), false);
});

// ============================================================
// 门闸：三种状态
// ============================================================

test('维护关：门闸不表态（调用方继续走正常逻辑）', function () {
  const ctx = makeContext('https://x.test/', OFF);
  assert.equal(maintenanceGate(ctx, false), null);
  assert.equal(maintenanceGate(ctx, true), null);
});

test('维护开 + 无凭证：页面给 HTML 503，API 给 JSON 503', async function () {
  const pageCtx = makeContext('https://x.test/page.html', ON);
  const pageGate = maintenanceGate(pageCtx, false);
  // 页面分支要先试着读 503.html，所以 gate.response 是 Promise
  const pageResp = await pageGate.response;
  assert.equal(pageResp.status, 503);
  assert.match(pageResp.headers.get('Content-Type'), /text\/html/);

  const apiCtx = makeContext('https://x.test/api/draft', ON);
  const apiGate = maintenanceGate(apiCtx, true);
  const apiResp = await apiGate.response;
  assert.equal(apiResp.status, 503);
  assert.match(apiResp.headers.get('Content-Type'), /application\/json/);
});

test('维护开 + 有凭证：标记 bypassed，不给 503', function () {
  const secret = 'k';
  const ctx = makeContext('https://x.test/?__fw_bypass=' + secret, {
    env: { MAINTENANCE_MODE: 'on', MAINTENANCE_BYPASS: secret },
  });
  const gate = maintenanceGate(ctx, false);
  assert.equal(gate.response, undefined);
  assert.equal(gate.bypassed, true);
});

// ============================================================
// 覆盖范围：整站都要挡，不能漏路径
// ============================================================

test('各类路径在维护期间都返回 503（不只是首页）', async function () {
  const paths = [
    '/',
    '/home.html',
    '/regions',
    '/rules.html',
    '/drafts/x.html',
    '/sandbox/',
    '/admin/',
    '/css/common.css',
    '/js/boot.js',
    '/fonts/InterVariable.woff2',
    '/local--files/a.png',
    '/api/draft',
    '/api/account/bootstrap',
    '/sitemap.xml',
    '/robots.txt',
    '/404.html',
    '/favicon.svg',
  ];

  // 用 'all' 档验"全站维护"时整站都挡：这是最坏情况，路径覆盖必须完整。
  for (const p of paths) {
    const ctx = makeContext('https://facesworld.gn0.cc' + p, ALL_ON);
    const gate = maintenanceGate(ctx, false, 'main');
    assert.ok(gate && gate.response, p + ' 没有被拦下');
    const resp = await gate.response;
    assert.equal(resp.status, 503, p + ' 状态码不是 503');
  }
});

test('子站域名在子站维护档下被挡', async function () {
  const hosts = [
    'https://sandbox.facesworld.gn0.cc/drafts/x',
    'https://download.facesworld.gn0.cc/',
    'https://admin.facesworld.gn0.cc/users',
    'https://other.facesworld.gn0.cc/x',
  ];
  for (const h of hosts) {
    const gate = maintenanceGate(makeContext(h, SUBS_ONLY), false, 'sub');
    assert.ok(gate && gate.response, h + ' 没有被拦下');
    const resp = await gate.response;
    assert.equal(resp.status, 503, h + ' 状态码不是 503');
  }
});

test('子站维护档下，主站不返回 503', function () {
  // 这正是 2026-12-05 起的状态：主站解除、子站继续挡。
  for (const p of ['/', '/home.html', '/regions', '/api/page', '/sitemap.xml']) {
    const gate = maintenanceGate(makeContext('https://facesworld.gn0.cc' + p, SUBS_ONLY), false, 'main');
    assert.equal(gate, null, p + ' 不该被 503 拦下');
  }
});
