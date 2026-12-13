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
// 维护状态按**站点**分档，不再是全站一刀切。三档开关在
// MAINTENANCE_SITES 里：
//
//   all    全站（主站 + 四个子站）都挡。终极大闸，平时是 false。
//   main   只挡主站。
//   subs   挡四个子站（sandbox / download / admin / other）。
//
// 除此之外还有一条**动作闸**：只要 `subs` 是 true，主站上的写操作
// （/api/* 的非 GET 请求）同样被挡。理由见 canWriteDuringSubsMaintenance
// 的注释 —— 主站页面此刻是公开可读的，不该再往里写尚未定稿的内容。
//
// env 覆盖优先级从高到低：
//
//   1. env.MAINTENANCE_MODE
//        'on' / 'true' / '1'    → 全站维护（等同 all）
//        'off' / 'false' / '0'  → 全站关闭（忽略下面两个分档开关）
//        'all' / 'main' / 'subs'→ 只把对应那一档打开
//        其它任意值            → 不予识别，回落到 MAINTENANCE_SITES
//      在 Cloudflare Pages 后台设环境变量，改这个要重新部署才生效。
//
//   2. MAINTENANCE_SITES（下面的常量）。改完提交即生效，最直接。
//
//   3. env.MAINTENANCE_BYPASS
//      设置一个只有你知道的字符串，然后带 ?__fw_bypass=<它> 访问一次，
//      会种一个 cookie，之后的浏览都不再被拦。
//      **不设这个变量就完全无法绕过** —— 默认安全。
//
// 为什么不做"改 KV 即时开关"：那要在每个请求上多一次 KV 读取，而整改
// 是一次性的短期状态。等真的需要"随时开关且不部署"时再说。

/**
 * 分站维护开关。
 *
 * 当前状态（2026-12-13）：
 *   主站     开放（可浏览、可写）
 *   登录/注册 可用
 *   四个子站  已开放
 *
 * 三档全关。上一轮配的是 subs: true —— 「能在主站看、能登录注册、但还不能
 * 写内容」，同时四个子站 503。现在子站要开，subs 归零；按
 * isReadOnlyBecauseSubsMaintenance 的规则，主站写操作也随之恢复。
 *
 * 改回维护时注意：`main: true` 只影响主站页面；`subs: true` 除挡住子站外，
 * 还会让主站的写操作进入**只读**（见 isReadOnlyBecauseSubsMaintenance），
 * 账号管理类路径由 api/_middleware.js 的 ACCOUNT_PATHS 单独放行。
 */
const MAINTENANCE_SITES = {
  all: false,
  main: false,
  subs: false,
};

/**
 * 编译期常量，供自测读取。
 *
 * 自测不能把"关"写死 —— 开关本身就是要随时改的，写死等于每次开关都要改测试。
 * 导出真实值，让测试断言"回落到了它"而不是"它等于 false"。
 */
export const MAINTENANCE_CONSTANT = MAINTENANCE_SITES;

/** 503 页面里展示的说明。改文案只改这里。 */
const MESSAGE = {
  title: '站点维护中',
  lead: '这个站点正在整改，暂时无法访问。',
  detail: '内容都还在，不需要担心。整改结束后会恢复正常访问，请稍后再来。',
  retry: '重新加载',
  home: '返回首页',
};

/** 主站可读、子站维护时，主站上的写操作被挡时给的说明。 */
const MESSAGE_READONLY = {
  title: '暂时只读',
  lead: '主站已恢复浏览，但其他站点还在整改。',
  detail:
    '在这期间主站暂时不能修改内容（保存页面、发评论、评分等）。' +
    '浏览不受影响，整改结束后会自动恢复。',
  retry: '重新加载',
  home: '返回首页',
};

const BYPASS_PARAM = '__fw_bypass';
const BYPASS_COOKIE = 'fw_maint_bypass';

/**
 * 当前的维护分档。
 *
 * 返回 `{ all, main, subs }` 三个布尔值。env 优先于常量：
 * 临时开关不用改代码。
 *
 * 注意 env 的 `off` 会把两档都关掉 —— 否则「关掉全站维护」在子站还开着
 * 的情况下会变成「只关了主站」，与操作者意图相反。
 */
export function maintenanceSites(env) {
  const flag = env && env.MAINTENANCE_MODE;

  if (flag === 'off' || flag === 'false' || flag === '0') {
    return { all: false, main: false, subs: false };
  }
  if (flag === 'all') return { all: true, main: false, subs: false };
  if (flag === 'main') return { all: false, main: true, subs: false };
  if (flag === 'subs') return { all: false, main: false, subs: true };
  if (flag === 'on' || flag === 'true' || flag === '1') {
    return { all: true, main: false, subs: false };
  }

  // 未识别（含未配置）→ 回落到常量
  return {
    all: !!MAINTENANCE_SITES.all,
    main: !!MAINTENANCE_SITES.main,
    subs: !!MAINTENANCE_SITES.subs,
  };
}

/**
 * 是否**有任何一档**处于维护状态。
 *
 * 这是兼容旧接口的粗粒度判断：`maintenanceGate` 需要它来提前短路。
 * 真正的逐请求判定用 `isSiteInMaintenance(env, siteType)`。
 */
export function isMaintenanceOn(env) {
  const s = maintenanceSites(env);
  return s.all || s.main || s.subs;
}

/**
 * 某个站点类型当前是否返回 503。
 *
 * @param {object} env
 * @param {'main'|'sub'|'unknown'} siteType  与 `_middleware.js` 的判定一致
 *
 * `unknown`（既不是主站也不是已登记子站的域名）按主站处理 —— 它最终会
 * 落到 404，此时跟着主站的开关走最直观。
 */
export function isSiteInMaintenance(env, siteType) {
  const s = maintenanceSites(env);
  if (s.all) return true;
  return siteType === 'sub' ? s.subs : s.main;
}

/**
 * 子站维护期间，主站上的写操作是否被挡。
 *
 * 这**不是**「主站也维护」—— 主站页面照常 200。
 *
 * 为什么要有这条：主站此刻公开可读，而审核台（admin）与沙盒（sandbox）
 * 都关着。如果主站还能写入，就会产生一批「已提交但没人能审」的内容：
 *   · 草稿提交审核后卡在队列里，作者看不到进度（admin 是 503）
 *   · 页面改名 / 删除会去改沙盒站的草稿与归档，而那边正在整改
 *   · 评论、评分会写进 D1，但发现问题时没有后台可处理
 * 把它降级成只读，语义正好是「已经在那里、没坏的东西可以看」。
 *
 * 只挡写操作，GET / HEAD / OPTIONS 一律放行 —— 读页面、读评论、读状态
 * 全部正常。
 */
export function isReadOnlyBecauseSubsMaintenance(env, siteType) {
  const s = maintenanceSites(env);
  if (s.all || s.main) return false;
  return s.subs && siteType !== 'sub';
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
export function renderMaintenancePage(request, msg) {
  return renderInlinePage(request, msg);
}

/**
 * 内联维护页（无外部依赖，任何情况下都能显示）。
 *
 * @param {Request} request
 * @param {object} [msg]  文案包，默认 MESSAGE；只读态传 MESSAGE_READONLY。
 *                        两个包的结构必须一致（title / lead / detail /
 *                        retry / home），否则模板会渲染出 undefined。
 * @param {number} [status] 状态码，默认 503
 * @param {string} [code]   页面上那个大字，默认 '503'
 */
function renderInlinePage(request, msg, code) {
  const M = msg || MESSAGE;
  const CODE = code || '503';
  const url = new URL(request.url);
  const where = url.pathname + url.search;
  const host = url.hostname;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(M.title)} · ${escapeHtml(host)}</title>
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
  <div class="code">${escapeHtml(CODE)}</div>
  <h1 class="title">${escapeHtml(M.title)}</h1>
  <div class="desc">
    <p>${escapeHtml(M.lead)}</p>
    <p>${escapeHtml(M.detail)}</p>
    <div class="path">${escapeHtml(where)}</div>
  </div>
  <div class="actions">
    <a class="btn" href="${escapeHtml(where)}">${escapeHtml(M.retry)}</a>
    <a class="btn" href="/">${escapeHtml(M.home)}</a>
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
function maintenanceHeaders(extra, readOnly) {
  const h = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'Pragma': 'no-cache',
    'X-Robots-Tag': 'noindex, nofollow',
    'X-FW-Maintenance': readOnly ? 'readonly' : 'on',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });

  // Retry-After 的语义是"整站稍后回来"。只读态下页面本来就是 200，
  // 只有写接口被拒 —— 别让爬虫以为这里 1 小时不可用。
  if (!readOnly) {
    // 告诉爬虫与客户端大约多久后再来。1 小时是保守值：整改通常以小时计，
    // 太短会招来大量重试，太长会让恢复后一段时间内仍被当作不可用。
    h.set('Retry-After', '3600');
  }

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
 * 主站只读态：子站维护中、主站可浏览，但主站上的写操作被挡。
 *
 * 状态码用 **403** 而不是 503，也不是 405：
 *   · 503 会让浏览器/爬虫以为整站挂了，而此刻页面完全是好的
 *   · 405 的语义是"这个资源不支持这个方法"，而方法本身支持，
 *     只是当前时间段被临时关掉
 *   · 403 表达"你的身份没问题、但此刻不允许"，与维护期的临时性最接近。
 *     而且 `api/_middleware.js` 里禁言/封禁/邮箱惩罚也一律用 403，
 *     前端已有统一的错误处理路径，不用新增分支。
 *
 * 页面请求（用户直接打开 /api/... 或提交表单后跳转）给说明页，
 * 接口请求给 JSON —— 与维护门的 isApi 判定一致。
 */
export function readOnlyResponse(context, isApi) {
  if (isApi) {
    return new Response(
      JSON.stringify({
        error: '主站已恢复浏览，但其他站点还在整改中，暂时不能修改内容。',
        readonly: true,
        maintenance: true,
        subsMaintenance: true,
      }),
      {
        status: 403,
        statusText: 'Forbidden',
        headers: maintenanceHeaders({ 'Content-Type': 'application/json; charset=utf-8' }, true),
      },
    );
  }

  return new Response(renderInlinePage(context.request, MESSAGE_READONLY, '403'), {
    status: 403,
    statusText: 'Forbidden',
    headers: maintenanceHeaders({ 'Content-Security-Policy': CSP_INLINE }, true),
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
 * 统一入口：当前请求所属站点处于维护状态、且无有效绕过凭证时，返回该给的
 * 503；否则返回 null，调用方继续走正常逻辑。
 *
 * @param {object} context
 * @param {boolean} isApi  由调用方传：两个中间件对"什么算 API"的判断不同
 *                         （根中间件按路径前缀，API 中间件本身就在 /api/ 下）
 * @param {'main'|'sub'|'unknown'} [siteType]
 *   当前请求所属站点。**应当传**；省略时按 'main' 处理 —— 把子站误判成
 *   主站的后果是该子站在维护期间仍然可访问，所以这个默认值是保守的那一侧。
 */
export function maintenanceGate(context, isApi, siteType) {
  const { request, env } = context;
  if (!isMaintenanceOn(env)) return null;

  if (hasBypass(request, env)) {
    return { bypassed: true };
  }

  if (!isSiteInMaintenance(env, siteType || 'main')) return null;

  return { response: isApi ? maintenanceJson() : maintenanceResponse(context) };
}
