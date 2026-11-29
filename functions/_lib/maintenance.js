// 全站维护开关
//
// 用途：站点整改期间把整站（含子站与 API）切到 503，改完再关掉。
//
// ── 为什么是 503 而不是 403 / 404 ─────────────────────────────
//
// 503 是唯一语义正确的"临时不可用"：
//   · 搜索引擎（Google / Bing）把它当作**可恢复**状态，保留已有索引，
//     不会像 404 / 410 那样把页面从结果里删掉，也不会像 403 那样判定
//     为"禁止抓取"。整改完站点回来，排名基本不受影响。
//   · 配套发 Retry-After，爬虫会按这个间隔重试而不是反复打。
//   · 返回的是真正的 503 状态码，不是 200 + "维护中"的假页面 ——
//     后者会让爬虫把维护页当成首页内容收录。
//
// 顺便：_headers 里已经给 /* 配了 X-Robots-Tag: noindex，这里再加一次
// 是为了不依赖 _headers —— Function 的响应不走 _headers 规则。
//
// ── 为什么页面是自包含的 ──────────────────────────────────────
//
// 站点已有的 500.html 引用了 /css/common.css 与 /js/boot.js，是完整外壳。
// 维护页不能这么写：整改期间正在改的恰恰可能是 common.css / boot.js，
// 那时维护页自己会白屏或排版塌掉 —— 偏偏用户最先看到的就是它。
//
// 所以维护页不引用任何外部资源：样式内联、无脚本、无字体。它必须在
// 站点任何一部分坏掉时仍然显示正常。
//
// ── 怎么开关 ─────────────────────────────────────────────────
//
// 三种方式，优先级从高到低：
//
//   1. env.MAINTENANCE_MODE = 'on' | 'off'
//      在 Cloudflare Pages 后台设环境变量。改这个同样要重新部署才生效
//      （Pages 的环境变量在构建/部署时注入），好处是不用改代码。
//
//   2. 下面的 MAINTENANCE 常量。改完提交即生效，最直接。
//
//   3. env.MAINTENANCE_BYPASS
//      设置一个只有你知道的字符串，然后带 ?__fw_bypass=<它> 访问一次，
//      会种一个 cookie，之后的浏览都不再被拦。
//      **不设这个变量就完全无法绕过** —— 默认安全。
//
// 为什么不做"改 KV 即时开关"：那要在每个请求上多一次 KV 读取，而整改
// 是一次性的短期状态。等真的需要"随时开关且不部署"时再说。

const MAINTENANCE = true;

/**
 * 编译期常量，供自测读取。
 *
 * 自测不能把"关"写死 —— 开关本身就是要随时改的，写死等于每次开关都要改测试。
 * 导出真实值，让测试断言"回落到了它"而不是"它等于 false"。
 */
export const MAINTENANCE_CONSTANT = MAINTENANCE;

/** 503 页面里展示的说明。改文案只改这里。 */
const MESSAGE = {
  title: '站点维护中',
  lead: '这个站点正在整改，暂时无法访问。',
  detail: '内容都还在，不需要担心。整改结束后会恢复正常访问，请稍后再来。',
  retry: '重新加载',
  home: '返回首页',
};

const BYPASS_PARAM = '__fw_bypass';
const BYPASS_COOKIE = 'fw_maint_bypass';

/**
 * 当前是否处于维护状态。
 *
 * env 优先于常量：临时开关不用改代码。
 */
export function isMaintenanceOn(env) {
  const flag = env && env.MAINTENANCE_MODE;
  if (flag === 'on' || flag === 'true' || flag === '1') return true;
  if (flag === 'off' || flag === 'false' || flag === '0') return false;
  return MAINTENANCE;
}

/**
 * 这次请求是否带了有效的绕过凭证。
 *
 * 没配 env.MAINTENANCE_BYPASS 时永远返回 false —— 不给"默认口令"留口子。
 */
export function hasBypass(request, env) {
  const secret = env && env.MAINTENANCE_BYPASS;
  if (!secret) return false;

  const url = new URL(request.url);
  if (url.searchParams.get(BYPASS_PARAM) === secret) return true;

  const cookie = request.headers.get('Cookie') || '';
  const m = cookie.match(new RegExp('(?:^|;\\s*)' + BYPASS_COOKIE + '=([^;]*)'));
  if (!m) return false;

  // decodeURIComponent 对非法百分号编码会抛 URIError（"%E0%A4%A"、"%zz"、"%"）。
  // 不接住的话异常会一路冒到 Workers，变成 500 —— 而这段代码**只在配了
  // MAINTENANCE_BYPASS 时才执行**，也就是"站长越急着进站越进不去"。
  //
  // 这是同类 bug 的复发：auth.js 的 getCookie 早就为此加了 try/catch，
  // 维护模块重新引入了它。非法编码一律当作"没有有效凭证"。
  let value;
  try {
    value = decodeURIComponent(m[1]);
  } catch (e) {
    return false;
  }
  return value === secret;
}

/**
 * 给放行响应补一个 cookie，免得每次导航都要带查询参数。
 *
 * Secure 只在 https 下加：本地 http 自测时带上 Secure 浏览器会直接丢弃。
 */
export function withBypassCookie(response, request, env) {
  const secret = env && env.MAINTENANCE_BYPASS;
  if (!secret) return response;

  const url = new URL(request.url);
  const parts = [
    BYPASS_COOKIE + '=' + encodeURIComponent(secret),
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=86400',
  ];
  if (url.protocol === 'https:') parts.push('Secure');

  // 304 / 204 不能带 body，用它们重建 Response 会抛
  //   TypeError: Response constructor: Invalid response status code 304
  //
  // 这条路径很容易被忽略：维护期间 + 已拿到 bypass cookie + 浏览器发条件
  // 请求，静态资源（css/js）就会走到这里，结果是随机 500，而且缓存热了才
  // 出现。304 本来也不需要重新发 Set-Cookie（客户端已有），直接原样返回。
  if (response.status === 304 || response.status === 204) return response;

  const out = new Response(response.body, response);
  out.headers.append('Set-Cookie', parts.join('; '));
  return out;
}

/** 把用户可控的字符串安全地放进 HTML 文本节点。 */
export function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 维护页 HTML。
 *
 * **一律用内联页**，不用站点的 503.html。这不是偷懒，是被验证过的结论。
 *
 * 站点根目录的 503.html 做得很漂亮（和 500.html 同一套外壳），但它是
 * 完整外壳页：引用 /css/common.css、/js/theme-init.js、/js/boot.js。
 * 而维护门挡的是**整站**——那些 css/js 同样返回 503，于是：
 *
 *   Refused to apply style from '/css/common.css' because its MIME type
 *   ('text/html') is not a supported stylesheet MIME type
 *
 * 结果就是一张没有任何排版的裸 HTML。这还是在浏览器里实测出来的：
 * 本地起了真实中间件、用 Edge 打开、看 console。
 *
 * 两个可以修但都不该走的方向：
 *
 *   1. 给 css/js/字体开白名单 → 维护期间还要对外服务静态资源，
 *      整改到一半换掉的样式会以半成品状态漏出去，"全站 503"就名不副实了。
 *   2. 让 503.html 内联成自包含 → 那它就退化成下面这个内联页了，
 *      多一次静态文件读取而已。
 *
 * 所以：内联页是这里唯一自洽的方案。代价是它不跟随用户的自定义主题、
 * 样式也比 503.html 朴素——维护页只需要说清一件事，这个代价可以接受。
 */
export function renderMaintenancePage(request) {
  return renderInlinePage(request);
}

/**
 * 内联维护页（无外部依赖，任何情况下都能显示）。
 */
function renderInlinePage(request) {
  const url = new URL(request.url);
  const where = url.pathname + url.search;
  const host = url.hostname;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(MESSAGE.title)} · ${escapeHtml(host)}</title>
<style>
  :root {
    --bg: #0b0b0b;
    --panel: #1a1a1a;
    --line: #2a2a2a;
    --text: #d4d4d4;
    --text-soft: #c0c0c0;
    --text-muted: #888;
  }
  @media (prefers-color-scheme: light) {
    :root {
      --bg: #f2f2f2;
      --panel: #ffffff;
      --line: #d8d8d8;
      --text: #1a1a1a;
      --text-soft: #333;
      --text-muted: #666;
    }
  }
  html, body { height: 100%; margin: 0; }
  body {
    background: var(--bg);
    color: var(--text-soft);
    font-family: 'Microsoft YaHei', 'PingFang SC', 'Hiragino Sans GB', system-ui, sans-serif;
    display: flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 24px;
    box-sizing: border-box;
  }
  .box { max-width: 520px; width: 100%; }
  .code {
    font-size: 4rem;
    font-weight: bold;
    letter-spacing: 10px;
    color: var(--text);
    line-height: 1;
    margin-bottom: 22px;
    opacity: 0.85;
  }
  .title {
    font-size: 1.4rem;
    color: var(--text);
    letter-spacing: 5px;
    margin: 0 0 18px;
    font-weight: normal;
  }
  .desc { font-size: 0.92rem; line-height: 1.9; color: var(--text-muted); }
  .desc p { margin: 0 0 8px; }
  .path {
    display: inline-block;
    margin-top: 18px;
    padding: 3px 12px;
    font-size: 0.78rem;
    color: var(--text-muted);
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 3px;
    word-break: break-all;
    line-height: 1.6;
    font-family: 'Cascadia Mono', Consolas, monospace;
  }
  .actions { margin-top: 30px; display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; }
  a.btn {
    display: inline-block;
    padding: 9px 28px;
    background: var(--panel);
    color: var(--text-soft);
    border: 1px solid var(--line);
    border-radius: 4px;
    text-decoration: none;
    font-size: 0.9rem;
    letter-spacing: 2px;
    transition: background 0.2s, color 0.2s;
  }
  a.btn:hover { background: var(--line); color: var(--text); }
  .face {
    font-family: serif;
    font-size: 1.6rem;
    color: var(--text-muted);
    letter-spacing: 8px;
    opacity: 0.4;
    margin-top: 34px;
    user-select: none;
  }
  @media (max-width: 480px) {
    .code { font-size: 3rem; letter-spacing: 8px; }
    .title { font-size: 1.15rem; letter-spacing: 3px; }
  }
</style>
</head>
<body>
<div class="box">
  <div class="code">503</div>
  <h1 class="title">${escapeHtml(MESSAGE.title)}</h1>
  <div class="desc">
    <p>${escapeHtml(MESSAGE.lead)}</p>
    <p>${escapeHtml(MESSAGE.detail)}</p>
    <div class="path">${escapeHtml(where)}</div>
  </div>
  <div class="actions">
    <a class="btn" href="${escapeHtml(where)}">${escapeHtml(MESSAGE.retry)}</a>
    <a class="btn" href="/">${escapeHtml(MESSAGE.home)}</a>
  </div>
  <div class="face">=)</div>
</div>
</body>
</html>`;
}

/**
 * 503 响应头。
 *
 * Cache-Control 必须是 no-store：维护页被 CDN 或浏览器缓存住，就会在
 * 整改结束后继续显示"维护中"，而且用户刷新也不一定生效 —— 这是这类
 * 开关最常见的事故。
 *
 * CSP 分两套：
 *
 *   内联回退页只用一段内联 <style>，可以收紧到 default-src 'none'。
 *
 *   站点自己的 503.html 引用了 /css/common.css、/js/boot.js 等，需要放行
 *   这些自站资源。**不能两处共用最紧的那条**：套上 default-src 'none' 之后
 *   所有样式与脚本都被拦，页面会变成裸 HTML —— 我第一版就是这么错的，
 *   线上看到的是"有内容但完全没排版"。
 */
function maintenanceHeaders(extra) {
  const h = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'Pragma': 'no-cache',
    // 告诉爬虫与客户端大约多久后再来。1 小时是保守值：整改通常以小时计，
    // 太短会招来大量重试，太长会让恢复后一段时间内仍被当作不可用。
    'Retry-After': '3600',
    'X-Robots-Tag': 'noindex, nofollow',
    'X-FW-Maintenance': 'on',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  if (extra) {
    for (const k of Object.keys(extra)) h.set(k, extra[k]);
  }
  return h;
}

/** 维护页的 CSP：不加载任何外部资源，只需放行内联样式。 */
const CSP_INLINE = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

/** 页面请求的 503。 */
export async function maintenanceResponse(context) {
  return new Response(renderInlinePage(context.request), {
    status: 503,
    statusText: 'Service Unavailable',
    headers: maintenanceHeaders({ 'Content-Security-Policy': CSP_INLINE }),
  });
}

/**
 * API 请求的 503。
 *
 * 返回 JSON 而不是 HTML：调用方是编辑器与站内脚本，它们按 JSON 解析失败
 * 信息。给一段 HTML 过去，它们只会显示"JSON 解析失败"，用户看不懂。
 */
export function maintenanceJson() {
  return new Response(
    JSON.stringify({
      error: '站点正在维护，暂时无法处理请求，请稍后再试。',
      maintenance: true,
      retryAfter: 3600,
    }),
    {
      status: 503,
      statusText: 'Service Unavailable',
      headers: maintenanceHeaders({ 'Content-Type': 'application/json; charset=utf-8' }),
    },
  );
}

/**
 * 统一入口：处于维护状态且无有效绕过凭证时，返回该给的 503；
 * 否则返回 null，调用方继续走正常逻辑。
 *
 * isApi 由调用方传：两个中间件对"什么算 API"的判断不同
 * （根中间件按路径前缀，API 中间件本身就在 /api/ 下）。
 */
export function maintenanceGate(context, isApi) {
  const { request, env } = context;
  if (!isMaintenanceOn(env)) return null;

  if (hasBypass(request, env)) {
    return { bypassed: true };
  }

  return { response: isApi ? maintenanceJson() : maintenanceResponse(context) };
}
