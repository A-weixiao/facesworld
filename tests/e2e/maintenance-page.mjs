// 维护页渲染自测（真浏览器）
//
// 存在理由：503 页面是"整站不可用时唯一还能显示的东西"，它自己不能出错。
// 静态分析看不出"引用了一个此刻也是 503 的样式表"这类问题，只有真浏览器
// 跑一遍才能发现——本轮就是这么发现 `503.html` 方案不成立的：
//
//   Refused to apply style from '/css/common.css' because its MIME type
//   ('text/html') is not a supported stylesheet MIME type
//
// 检查项：
//   1. HTTP 状态码是 503（不是 200）
//   2. 页面能正常排版（body 有背景色、字体不是浏览器默认衬线体）
//   3. 控制台没有资源加载错误（证明它真的不依赖任何外部文件）
//   4. 内容完整：503、标题、维护原因（全面 UI 美化；完善与 PC 端应用的融合）、路径、两个按钮
//
// 用法：node tests/e2e/maintenance-page.mjs

import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

import { onRequest } from '../../functions/_middleware.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
void ROOT;

let failures = 0;
function check(name, cond, detail) {
  if (!cond) failures++;
  console.log((cond ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

// 起一个把中间件包成 HTTP 服务的最小服务器。
const server = http.createServer(async function (req, res) {
  const ctx = {
    request: new Request('https://facesworld.gn0.cc' + req.url),
    env: { BASE_DOMAIN: 'facesworld.gn0.cc' }, // 故意不给 ASSETS
    waitUntil: function () {},
    next: async function () {
      // 维护期间不该走到这里
      return new Response('STATIC-SHOULD-NOT-BE-SERVED', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    },
  };

  const resp = await onRequest(ctx);
  res.writeHead(resp.status, Object.fromEntries(resp.headers));
  res.end(Buffer.from(await resp.arrayBuffer()));
});

await new Promise(function (r) {
  server.listen(0, '127.0.0.1', r);
});
const port = server.address().port;

const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ viewport: { width: 900, height: 640 } });

const consoleErrors = [];
page.on('console', function (m) {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
const pageErrors = [];
page.on('pageerror', function (e) {
  pageErrors.push(String(e));
});

const resp = await page.goto('http://127.0.0.1:' + port + '/drafts/region-abc.html?tab=history', {
  waitUntil: 'load',
});
await page.waitForTimeout(700);

check('HTTP 状态码是 503', resp.status() === 503, 'status=' + resp.status());

const info = await page.evaluate(function () {
  const cs = getComputedStyle(document.body);
  const code = document.querySelector('.code');
  return {
    bg: cs.backgroundColor,
    font: cs.fontFamily,
    codeText: code ? code.textContent : '',
    codeSize: code ? getComputedStyle(code).fontSize : '',
    h1: (document.querySelector('h1') || {}).textContent || '',
    lead: (document.querySelector('.desc p') || {}).textContent || '',
    path: (document.querySelector('.path') || {}).textContent || '',
    buttons: Array.from(document.querySelectorAll('a.btn')).map(function (a) {
      return a.textContent;
    }),
    externalRefs:
      document.querySelectorAll('link, script').length,
  };
});

check('内容：503 大字', info.codeText === '503', info.codeText);
check('内容：标题说明网站暂时无法访问', info.h1.indexOf('暂时无法访问') !== -1, info.h1);
check('内容：写明维护原因', (info.lead || '').indexOf('全面 UI 美化') !== -1 && (info.lead || '').indexOf('完善与 PC 端应用的融合') !== -1, info.lead || '');
check('内容：显示请求路径', info.path.indexOf('region-abc') !== -1, info.path);
check('内容：两个按钮', info.buttons.length === 2, info.buttons.join(' / '));
check('不引用任何外部文件', info.externalRefs === 0, info.externalRefs + ' 个 link/script');

// 排版正常 = 有背景色 + 字体不是浏览器默认衬线体。
// 如果样式没生效，body 会是透明背景 + Times New Roman。
check('排版生效：body 有背景色', info.bg !== 'rgba(0, 0, 0, 0)', info.bg);
check('排版生效：字号被样式控制', info.codeSize === '64px', info.codeSize);
check(
  '排版生效：字体不是浏览器默认衬线体',
  info.font.indexOf('Times New Roman') === -1,
  info.font.slice(0, 60),
);

// 浏览器会为"文档本身就是 503"记一条 Failed to load resource —— 那是这次
// 请求本身，不是它引用的资源。我们真正要排除的是"引用了某个此刻也返回
// 503 的 css/js"，那种错误带具体 URL 与 MIME 提示。
const realErrors = consoleErrors.filter(function (e) {
  return e.indexOf('status of 503') === -1;
});
check('控制台无资源加载错误', realErrors.length === 0, realErrors.slice(0, 2).join(' | '));
check('无未捕获脚本错误', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

await page.screenshot({ path: path.join(__dirname, '..', 'screenshots', 'maintenance-503.png') });

await browser.close();
server.close();

console.log('\n通过 ' + (failures === 0 ? '全部' : '有 ' + failures + ' 项失败'));
if (failures) process.exitCode = 1;
