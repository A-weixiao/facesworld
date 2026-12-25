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
// 维护状态按**站点**分档，不再是全站一刀切。开关在 MAINTENANCE_SITES 里，
// 主站一档、每个子站各一档：
//
//   all       全站（主站 + 四个子站）都挡。终极大闸，平时是 false。
//   main      只挡主站。
//   sandbox   挡沙盒站。
//   download  挡下载站。
//   admin     挡职员站（审核台）。
//   other     挡杂项站。
//
// 早先子站是打包成一档 `subs` 的，四个站只能同开同关。那在"先只开沙盒站
// 试一下"这种场景下不够用 —— 要么全开要么全关。拆成每站一档后，
// 沙盒站可以单独放出来，职员站与下载站继续挡着。
//
// 除了站点闸，还有一条**动作闸**：只要职员站（admin）还关着，主站上的
// 写操作（/api/* 的非 GET 请求）同样被挡。理由见
// isReadOnlyBecauseAdminMaintenance 的注释 —— 审核台关着的时候让人往
// 主站写内容，只会堆出一批没人能审的东西。
//
// env 覆盖优先级从高到低：
//
//   1. env.MAINTENANCE_MODE
//        'on' / 'true' / '1'    → 全站维护（等同 all）
//        'off' / 'false' / '0'  → 全站关闭（忽略下面两个分档开关）
//        'all'                → 全站（主站 + 子站）
//        'main'               → 只挡主站
//        'subs'               → 挡全部子站（四个一起，兼容旧的档位）
//        'sandbox' / 'download' / 'admin' / 'other'
//                             → 只挡对应那一个子站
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
 * 当前状态（全面 503）：全站（主站 + 四个子站，含 API）统一返回 503。
 * 原因：全面 UI 美化；完善与 PC 端应用的融合（文案见下面的 MESSAGE）。
 * 由 `all: true` 打开；恢复时把它改回 false 即可（子站档位按需单独保留）。
 *
 * 注意：`all: true` 时子站的单独档位不再起作用（全站已被挡）；
 * `main: true` 只影响主站页面；`admin: true` 除挡住职员站外，还会让主站的
 * 写操作进入**只读**（见 isReadOnlyBecauseAdminMaintenance），账号管理类路径
 * 由 api/_middleware.js 的 ACCOUNT_PATHS 单独放行。 */
const MAINTENANCE_SITES = {
  all: true,
  main: false,
  sandbox: false,
  download: true,
  admin: true,
  other: true,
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
  title: '网站暂时无法访问',
  lead: '全面 UI 美化；完善与 PC 端应用的融合。',
  detail: '内容都还在，不需要担心。改版完成后会恢复正常访问，请稍后再来。',
  retry: '重新加载',
  home: '返回首页',
};

/** 主站可读、审核台维护时，主站上的写操作被挡时给的说明。 */
const MESSAGE_READONLY = {
  title: '暂时只读',
  lead: '主站可以浏览，但审核台还在整改。',
  detail:
    '审核台还没开，这段时间提交的内容没人能审，所以主站暂时不能修改' +
    '（保存页面、发评论、评分等）。浏览不受影响，审核台开放后自动恢复。',
  retry: '重新加载',
  home: '返回首页',
};

const BYPASS_PARAM = '__fw_bypass';
const BYPASS_COOKIE = 'fw_maint_bypass';

/**
 * 子站的档位名，与 _middleware.js 的 SUB_SITES 键一致。
 *
 * 顺序固定，便于报错信息与文档保持一致。
 */
export const SUB_SITE_KEYS = ['sandbox', 'download', 'admin', 'other'];

/** 全部档位都关的状态。每次返回新对象，避免调用方改到共享常量。 */
function allOff() {
  return {
    all: false,
    main: false,
    sandbox: false,
    download: false,
    admin: false,
    other: false,
  };
}

/**
 * 当前的维护分档。
 *
 * 返回 `{ all, main, sandbox, download, admin, other }`。env 优先于常量：
 * 临时开关不用改代码。
 *
 * 主站一档、每个子站各一档。早先四个子站打包成 `subs` 一档，只能同开
 * 同关，没法表达「先只开沙盒站」；拆开后 `subs` 仍作为"四个一起挡"的
 * 便捷写法保留，行为与旧版一致。
 *
 * 注意 env 的 `off` 会把所有档都关掉 —— 否则「关掉全站维护」在某个
 * 子站还开着的情况下会变成「只关了主站」，与操作者意图相反。
 */
export function maintenanceSites(env) {
  const flag = env && env.MAINTENANCE_MODE;

  if (flag === 'off' || flag === 'false' || flag === '0') return allOff();
  if (flag === 'all') return { ...allOff(), all: true };
  if (flag === 'main') return { ...allOff(), main: true };
  if (flag === 'subs') {
    const s = allOff();
    for (const k of SUB_SITE_KEYS) s[k] = true;
    return s;
  }
  if (SUB_SITE_KEYS.indexOf(flag) !== -1) {
    return { ...allOff(), [flag]: true };
  }
  if (flag === 'on' || flag === 'true' || flag === '1') {
    return { ...allOff(), all: true };
  }

  // 未识别（含未配置）→ 回落到常量
  return {
    all: !!MAINTENANCE_SITES.all,
    main: !!MAINTENANCE_SITES.main,
    sandbox: !!MAINTENANCE_SITES.sandbox,
    download: !!MAINTENANCE_SITES.download,
    admin: !!MAINTENANCE_SITES.admin,
    other: !!MAINTENANCE_SITES.other,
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
  if (s.all || s.main) return true;
  return SUB_SITE_KEYS.some((k) => s[k]);
}

/**
 * 某个站点类型当前是否返回 503。
 *
 * @param {object} env
 * @param {'main'|'sub'|'unknown'} siteType  与 `_middleware.js` 的判定一致
 * @param {string} [sitePrefix]  子站前缀（sandbox / download / admin / other）。
 *   只有 siteType === 'sub' 时才会用到。
 *
 * `unknown`（既不是主站也不是已登记子站的域名）按主站处理 —— 它最终会
 * 落到 404，此时跟着主站的开关走最直观。
 *
 * 传了 siteType 为 'sub' 却没给前缀时，按**挡**处理。这个默认值是保守的
 * 那一侧：宁可让一个正在维护的子站多 503 一次，也不要让它漏出来。
 */
export function isSiteInMaintenance(env, siteType, sitePrefix) {
  const s = maintenanceSites(env);
  if (s.all) return true;
  if (siteType !== 'sub') return s.main;
  if (!sitePrefix) return true;
  if (SUB_SITE_KEYS.indexOf(sitePrefix) === -1) return true;
  return !!s[sitePrefix];
}

/**
 * 审核台（职员站）维护期间，主站上的写操作是否被挡。
 *
 * 这**不是**「主站也维护」—— 主站页面照常 200。
 *
 * 为什么挂在审核台上：内容流转的终点是审核台。职员站关着的时候，主站
 * 每多写一条就多一条没人能审的东西：
 *   · 草稿提交审核后卡在队列里，作者看不到进度（admin 是 503）
 *   · 页面改名 / 删除会去改沙盒站的草稿与归档，而那边可能也在整改
 *   · 评论、评分会写进 D1，但发现问题时没有后台可处理
 * 把它降级成只读，语义正好是「已经在那里、没坏的东西可以看」。
 *
 * 为什么不再看 download / other：这两个站与内容审核无关，下载站挂着
 * 不该牵制主站的评论与草稿。早先 `subs` 一档打包四个子站时，任一子站
 * 维护都会让主站只读，范围过宽；现在按站点拆开，只认 admin。
 *
 * 页面上仍可浏览：只挡写操作，GET / HEAD / OPTIONS 一律放行 ——
 * 读页面、读评论、读状态全部正常。子站自己不在只读语义里，它整个是 503。
 */
export function isReadOnlyBecauseAdminMaintenance(env, siteType, requestOrUrl) {
  const s = maintenanceSites(env);
  // 全站或主站整个在维护时由 503 负责，不需要再叠一层只读
  if (s.all || s.main) return false;
  if (siteType === 'sub') return false;
  // 本地开发服务（localhost / 127.0.0.1 / [::1]）不受只读限制：与 maintenanceGate 的回环豁免一致。
  // 不传 request 时保持原行为（只看 env 与 siteType），旧调用方与测试不受影响。
  if (requestOrUrl && isLocalLoopbackHost(requestOrUrl)) return false;
  return !!s.admin;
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
 * 这次请求是否来自「本机回环」的本地开发服务（`wrangler pages dev`、本地测试服务器）。
 *
 * 背景：全站 503 维护门原本把 localhost / 127.0.0.1 / [::1] 也一起挡了。
 * 但本地开发服务（README「本地开发 → 起本地服务」：`npx wrangler pages dev . --d1 DB --kv EMAIL_KV`）
 * 跑的是同一份 functions，于是开发者在本地打开 http://localhost:8787 或
 * http://127.0.0.1:8787 时同样只看到 503 维护页，本地改完的页面 / 接口完全没法验证。
 *
 * 判定只看请求 URL 的主机名是不是回环地址（IP 字面量，不解析 DNS、不看 Host / X-Forwarded-Host 等请求头）：
 *   · localhost、127.0.0.1、[::1]  → 本地，维护门放行，不进只读判定
 *   · 其它任何域名（含 *.facesworld.gn0.cc、*.pages.dev、预览域名、看起来像 localhost 的伪造名）→ 照常维护
 * 这只影响「维护期间本机调试」：公网用户与生产域名永远拿不到这条例外，
 * 也不存在可以伪造的请求头。维护文案与 MESSAGE 不变。
 *
 * @param {Request|string|URL} requestOrUrl
 */
export function isLocalLoopbackHost(requestOrUrl) {
  let url;
  try {
    url = requestOrUrl instanceof Request || (requestOrUrl && typeof requestOrUrl.url === 'string')
      ? new URL(requestOrUrl.url)
      : new URL(String(requestOrUrl));
  } catch (e) {
    return false;
  }
  // URL.hostname 对 IPv6 带方括号；统一小写、去掉方括号与端口判断
  const host = String(url.hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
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
    transition: background 0.2s cubic-bezier(0.4, 0, 0.2, 1), color 0.2s cubic-bezier(0.4, 0, 0.2, 1);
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
 * 主站只读态：审核台维护中、主站可浏览，但主站上的写操作被挡。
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
        error: '主站可以浏览，但审核台还在整改，暂时不能修改内容。',
        readonly: true,
        maintenance: true,
        // 保留旧字段名：前端已有代码按它判断"是维护导致的只读"，
        // 改名要同步改前端，没有收益。语义已收窄为"审核台维护"。
        subsMaintenance: true,
        adminMaintenance: true,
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
      error: '网站暂时无法访问：全面 UI 美化；完善与 PC 端应用的融合。请稍后再试。',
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
 * @param {string} [sitePrefix]
 *   子站前缀（sandbox / download / admin / other）。siteType 为 'sub' 时
 *   必须给，否则按"这个子站正在维护"处理 —— 同样是保守的那一侧。
 */
export function maintenanceGate(context, isApi, siteType, sitePrefix) {
  const { request, env } = context;
  if (!isMaintenanceOn(env)) return null;

  // 本机回环（localhost / 127.0.0.1 / [::1]）的本地开发服务不受维护门影响：开发者要能看本地改动。
  if (isLocalLoopbackHost(request)) return null;

  if (hasBypass(request, env)) {
    return { bypassed: true };
  }

  if (!isSiteInMaintenance(env, siteType || 'main', sitePrefix)) return null;

  return { response: isApi ? maintenanceJson() : maintenanceResponse(context) };
}
