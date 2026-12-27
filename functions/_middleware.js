// 根级中间件：基于主域名动态解析子站
// 职责：识别请求属于主站还是子站，并对子站请求做路径重写

import { getUserFromRequest } from './_lib/auth.js';
import { injectMeta } from './_lib/meta.js';
// 账号管理路径清单：只读态下要放行它们（否则登录/注册的 POST 会被
// 这里的只读守卫先挡掉，根本走不到 API 中间件）。
import { ACCOUNT_PATHS } from './_lib/account-paths.js';
// SUB_SITES 的单一来源在 _lib/sites.js —— 它同时供 /api/sites 与搜索页
// 的下拉框使用。原来这份常量只写在本文件里且不导出，前端另有一份
// window.fwSites，新增站点要改两处、漏一处就漂移。
import { SUB_SITES } from './_lib/sites.js';
import {
  maintenanceGate,
  withBypassCookie,
  isReadOnlyBecauseAdminMaintenance,
  readOnlyResponse,
} from './_lib/maintenance.js';

// 子站通用资源。命中这里直接放行，不做子站路径重写。
//
// editor.html 也必须在这里：它介绍的是桌面编辑器，沙盒站的草稿页会跳
// 到 /editor.html?path=…，如果不在白名单，沙盒域名下会被重写成
// /sandbox/editor.html 而 404。
//
// 图标类必须单独列全，不能只写 favicon：
//   站点图标已经在 2445dea 收敛成「一份 SVG + 平台强制的 PNG」，但白名单
//   原先还是 CSS 早期那套 favicon[^/]*\.(ico|png)$。于是：
//     · /favicon.svg          不匹配 → 子站上被重写成 /sandbox/favicon.svg → 404
//     · /android-chrome-*.png 不匹配 → 同上，PWA 安装时图标取不到
//   根目录已无 favicon.ico / favicon-16x16.png / favicon-32x32.png（同一次
//   提交删掉了），保留 ico/png 分支只是兜底：将来若有人补 .ico，不至于
//   又在子站上 404。
//
// svg 单独写一条而不是并进 favicon 的字符类，是因为 MIME 与缓存策略不同
// （见 _headers），且它现在是唯一真正生效的 favicon。
//
// ⚠️ 四个错误页必须**全都**在列（403 / 404 / 500 / 503）。
// 曾经只有 403 与 404 —— 于是子站上的 /500.html、/503.html 会被重写成
// /sandbox/500.html 而 404。这两个页面恰恰是"出事了给你看"的那两张，
// 在错误路径上再叠一层错误，用户看到的就是一个找不到的 404。
const COMMON =
  /^\/(api\/|js\/|css\/|fonts\/|avatars\/|local--files\/|users(\/|$)|forum(\.html)?$|editor(\.html)?$|login(\.html)?$|register(\.html)?$|search(\.html)?$|favicon[^\/]*\.(ico|png|svg)$|apple-touch-icon\.png$|android-chrome-[^\/]*\.png$|site\.webmanifest$|robots\.txt$|sitemap\.xml$|(?:403|404|500|503)\.html$|rules\.html$|terms\.html$|privacy\.html$|policy-harassment\.html$|policy-license\.html$|policy-account\.html$|policy-rating\.html$)/;

// SUB_SITES 已从 _lib/sites.js 引入（见文件顶部），不再写死在这里。

const MAIN_EXCLUDES = ['sandbox', 'admin', 'drafts', 'download', 'other'];

/**
 * 返回 403 页面。
 *
 * 原来的实现是把路径改写成 `/__internal_render_403__` 然后 `next()`，
 * 指望 Pages 对未知路径返回某个 "错误页" 再套上 403 状态码。
 *
 * 问题：全仓没有这个路由，Pages 对未知路径的默认行为是返回 403.html
 * 还是 404.html 取决于配置。若返回 404.html，用户看到的正文会写着
 * "404 页面不存在"，而状态码是 403 —— 自相矛盾，也没告诉用户真实原因。
 *
 * 现在改成自包含的静态 HTML：不依赖任何路由，正文与状态码一致。
 * 样式沿用站点的深色配色，体量约 1KB。
 */
/**
 * 是否是内部错误页派生出来的请求。
 *
 * 用路径而不是请求头：请求头客户端可伪造，路径虽然也可构造，但这两个
 * 前缀指向的是不存在的页面 —— 即使有人直接请求，得到的也是空 404，
 * 拿不到任何数据。而请求头的漏洞是"跳过全部鉴权直接读静态文件"。
 */
const INTERNAL_RENDER_PATHS = [
  '/__internal_render_403__',
  '/__internal_never_exists_404__',
];

function isInternalRenderPath(pathname) {
  return INTERNAL_RENDER_PATHS.includes(pathname);
}

function render403(context, request) {
  const html = `<!DOCTYPE html>
<html lang="zh-CN" data-theme="dark">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>无法访问 · Face's World维基</title>
<style>
  html,body{height:100%;margin:0}
  body{background:#0b0b0b;color:#c0c0c0;
    font-family:'Microsoft YaHei','PingFang SC',sans-serif;
    display:flex;align-items:center;justify-content:center;text-align:center}
  .box{max-width:520px;padding:40px 24px}
  .code{font-size:4rem;font-weight:bold;letter-spacing:10px;color:#d4d4d4;
    line-height:1;margin-bottom:20px;opacity:.85}
  .title{font-size:1.4rem;color:#d4d4d4;letter-spacing:5px;margin-bottom:18px;font-weight:normal}
  .desc{font-size:.92rem;line-height:1.9;color:#888}
  .path{display:inline-block;margin-top:16px;padding:3px 12px;font-size:.78rem;
    color:#777;background:#1a1a1a;border:1px solid #2a2a2a;border-radius:3px;
    word-break:break-all;line-height:1.6}
  a{display:inline-block;margin-top:26px;padding:9px 28px;background:#1a1a1a;
    color:#b0b0b0;border:1px solid #2a2a2a;border-radius:4px;
    text-decoration:none;font-size:.9rem;letter-spacing:2px}
  a:hover{background:#2d2d2d;color:#e0e0e0;border-color:#3a3a3a}
</style>
</head>
<body><div class="box">
  <div class="code">403</div>
  <div class="title">无法访问</div>
  <div class="desc">
    <p>这个页面没有公开，或者你没有访问权限。</p>
    <p>如果你认为这是误判，请联系站长。</p>
    <div class="path"></div>
  </div>
  <a href="/">返回首页</a>
</div>
<script>
  // 路径用 JS 填而不是服务端拼：避免把用户可控的 URL 直接写进 HTML
  // （虽然静态页不执行服务端模板，但少一处拼接就少一处犯错机会）
  var el = document.querySelector('.path');
  if (el) el.textContent = location.pathname + location.search;
</script>
</body></html>`;

  return new Response(html, {
    status: 403,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}

function render404(context, request) {
  const url = new URL(request.url);
  url.pathname = '/__internal_never_exists_404__';
  // 不再设 x-internal-404 头：递归保护改由 isInternalRenderPath 判断路径，
  // 用请求头会被客户端伪造（那正是刚修掉的绕过漏洞）。
  const newReq = new Request(url.toString(), request);
  return context.next(newReq).then((resp) => {
    return new Response(resp.body, { status: 404, headers: resp.headers });
  });
}

/**
 * 判定请求所属站点。
 *
 * 维护门要在最前面按站点分档，而原来的站点判定写在 handleRequest 里、
 * 位置靠后 —— 所以把这段提成独立函数，两处共用同一份规则，避免"门用一套
 * 判定、路由用另一套"。
 *
 * 与 handleRequest 里的逻辑必须保持一致：主站 / 已登记子站 / 其它
 * （其它包括 *.pages.dev、localhost、127.0.0.1 —— 一律按主站处理，
 * 因为它们是同一份部署的预览入口）。
 */
function detectSite(context) {
  const url = new URL(context.request.url);
  const env = context.env;
  const host = url.hostname;
  const baseDomain = (env && env.BASE_DOMAIN) || 'facesworld.gn0.cc';

  if (host === baseDomain) return { siteType: 'main', site: null };

  if (host.endsWith('.' + baseDomain)) {
    const prefix = host.replace('.' + baseDomain, '');
    if (SUB_SITES[prefix]) {
      return { siteType: 'sub', site: { prefix, ...SUB_SITES[prefix] } };
    }
    // 认识 baseDomain 但前缀没有登记：按"未知域名"处理，最终会 404。
    return { siteType: 'unknown', site: null };
  }

  if (host.endsWith('.pages.dev') || host === 'localhost' || host.startsWith('127.0.0.1') || host === '[::1]') {
    return { siteType: 'main', site: null };
  }

  return { siteType: 'unknown', site: null };
}

export async function onRequest(context) {
  const { request, env } = context;

  // ============================================================
  // 0. 维护开关（按站点分档）
  // ============================================================
  //
  // 放在**最前面**，在一切鉴权、路径检查、子站路由之前。整改期间要挡的
  // 是一整个站点，不是某条路径 —— 漏在某处放行等于整改期间还在对外服务。
  //
  // 2026-12-05 起不再是全站一刀切：主站可以单独解除，子站继续挡。
  // 所以这里必须先算出站点类型再进门；detectSite 与 handleRequest
  // 用的是同一份规则（提取成了函数，避免两套判定漂移）。
  //
  // isApi 要按路径判断，不能一律传 false：
  //
  //   /api/* 的响应必须是 JSON。调用方是编辑器和站内脚本，它们按 JSON
  //   解析错误信息；给一段 HTML 过去，界面上只会显示"JSON 解析失败"。
  //
  //   这里必须自己判断，不能指望 functions/api/_middleware.js —— 根中间件
  //   先跑，它一旦返回响应，API 中间件根本没机会执行。第一版就是这样，
  //   结果 /api/account/bootstrap 返回了整张维护页 HTML。
  const isApiPath = new URL(request.url).pathname.startsWith('/api/');
  const { siteType, site } = detectSite(context);

  // 例外：内部错误页派生的路径（见下）不进维护判断，否则 403/404 页
  // 会在维护期间被替换成维护页，状态码与正文就对不上了。
  if (!isInternalRenderPath(new URL(request.url).pathname)) {
    const gate = maintenanceGate(context, isApiPath, siteType, site && site.prefix);
    // gate.response 对页面请求是 Promise（要先试着读 503.html），要 await
    if (gate && gate.response) return await gate.response;
    if (gate && gate.bypassed) {
      // 带了正确的绕过凭证：照常走后面全部逻辑，并顺手种 cookie，
      // 免得之后每次导航都要带查询参数。
      const resp = await handleRequest(context);
      return withBypassCookie(resp, request, env);
    }

    // ==========================================================
    // 0.5 主站只读态
    // ==========================================================
    //
    // 审核台还在整改、主站已解除时，主站**可以浏览但不能写**。
    //
    // 判定放在维护门之后：带了 bypass 凭证的请求在上面已经 return，
    // 不会走到这里，站长仍然可以正常写入（整改期间要靠他改东西）。
    //
    // 只挡非 GET/HEAD/OPTIONS。例外是账号管理路径（ACCOUNT_PATHS）：
    // 登录、注册、发验证码、改密码、绑邮箱、注销这些操作不改动公开内容，
    // 只涉及账号自己的事，挡掉会让站点变成「只能看不能进」。
    //
    // ⚠️ 这个放行**必须写在这里**。只给 API 中间件加放行是无效的：
    // 根中间件跑在 API 中间件之前，它一旦返回 403，请求就到不了 API 层。
    // 12cdd67 曾经只改了 api/_middleware.js，结果主站开着、登录注册却全被
    // 这里挡掉（点注册没反应）。
    //
    // 为什么不连页面里的 POST 一起考虑：本站没有"POST 到 HTML 页面"
    // 的路由，所有写操作都打 /api/*，所以这里按方法 + 路径前缀判断
    // 已经覆盖全部写入口。isApiPath 只用来决定回 JSON 还是回说明页。
    if (isReadOnlyBecauseAdminMaintenance(env, siteType, request)) {
      const m = request.method;
      if (m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS') {
        const accountPath = ACCOUNT_PATHS[new URL(request.url).pathname];
        if (!accountPath) {
          return readOnlyResponse(context, isApiPath);
        }
      }
    }
  }

  return await handleRequest(context);
}

/**
 * 原来的 onRequest 主体。
 *
 * 拆出来是为了让维护开关能在"最前面拦一次、放行后再补 cookie"，
 * 而不用把那段逻辑复制两份。
 */
async function handleRequest(context) {
  const { request, env, next } = context;

  // 1. 防止内部错误页递归
  //
  // ⚠️ 这里**不能**用请求头做判断。
  //
  // 原实现是：
  //   if (request.headers.get('x-internal-404') === '1' || ...) return next();
  // 而请求头由客户端完全可控 —— 任何人执行
  //   curl -H 'x-internal-404: 1' https://.../drafts/xxx.html
  // 就会跳过本函数的**全部**路径检查（主站目录封禁、admin 站鉴权、
  // 草稿鉴权），直接落到 Pages 的静态文件服务。等于所有访问控制都可绕过。
  //
  // 现在改成只认内部派生的 URL 路径。路径同样出现在请求里，但这两个
  // 前缀是刻意构造的"永不存在的页面"：
  //   · 即使有人直接请求它，命中的也是 404，拿不到任何内容
  //   · 递归保护只需要保证"内部生成的请求不再被本函数处理"，
  //     用路径判断已经足够
  if (isInternalRenderPath(new URL(request.url).pathname)) {
    return next();
  }

  const url = new URL(request.url);
  const path = url.pathname;

  // 2. 识别当前请求属于主站还是子站
  //
  // 这一步被提到 COMMON 放行**之前**。原因见下面的 admin 分支：
  // COMMON 里有 `users(\/|$)`，本意是放行主站的用户主页 /users/<名字>，
  // 但 admin 子站上的 /users 也会命中它 —— 于是请求在第 3 步就 next() 了，
  // 根本走不到鉴权，未登录访客能拿到 admin/users.html。
  //
  // 代价只是把几个字符串比较挪前面，没有额外开销。
  //
  // 判定逻辑已提到模块级的 detectSite()，与维护门共用同一份。
  // 两处各写一份的后果是"门按主站放行、路由按子站处理"，那种漂移
  // 极难在测试里暴露出来。
  const detected = detectSite(context);
  const siteType = detected.siteType;
  const currentSite = detected.site;

  // 3. 职员站终极防御
  //
  // 必须放在 COMMON 之前，否则 /users 这类同时出现在公共白名单里的路径会
  // 绕过鉴权。这里自己按需放行静态资源与 API，不依赖 COMMON。
  //
  // 白名单刻意写得比 COMMON 窄：admin 站只需要样式、脚本、字体、图标，
  // 不需要 /users/xxx、/forum、/editor.html 这些主站公共页。
  if (siteType === 'sub' && currentSite.prefix === 'admin') {
    const isAsset =
      path.startsWith('/api/') ||
      /\.(css|js|mjs|woff2?|png|jpe?g|gif|svg|ico|webmanifest)$/i.test(path) ||
      path === '/site.webmanifest';

    if (!isAsset) {
      const user = await getUserFromRequest(request, env);
      if (!user || (!user.is_admin && !user.is_owner)) {
        return render403(context, request);
      }
    }

    // 已放行：走原逻辑（子站目录判断 → 重写）
  }

  // 4. 公共资源放行（必须放在路由重写前面）
  // 这样不管在哪个子站，请求 /css/ 或 /js/ 都会正确指向根目录的资源
  //
  // 这里也调用 injectMeta：它内部按 Content-Type 判断，非 HTML 直接原样
  // 返回，所以静态资源不会有额外开销。
  if (COMMON.test(path)) {
    return await injectMeta(await next(), url);
  }

  // 5. 主站逻辑：拦截敏感目录
  if (siteType === 'main') {
    for (const dir of MAIN_EXCLUDES) {
      if (path === `/${dir}` || path === `/${dir}/` || path.startsWith(`/${dir}/`)) {
        return render403(context, request);
      }
    }

    // 创作者教程只在沙盒站：sandbox/tutorial.html。
    //
    // 这里**刻意不做** /tutorial → /sandbox/tutorial.html 的重写。
    //
    // 曾经有过这个重写：因为主站侧栏、新用户欢迎消息、sitemap、沙盒落地页
    // 四处都写 `/tutorial`，而文件在 sandbox 下，为了"点侧栏第一条不 404"
    // 就重写过去，还得把 canonical 手动掰回 /tutorial（否则会指向被 robots
    // 禁止的 /sandbox/tutorial）。
    //
    // 现在撤掉：主站没有这个页面就是没有，走正常的 404。
    // 教程归属于沙盒站，要从主站访问就显式写沙盒地址，靠重写让人以为
    // 主站有一份教程是假的。

    return await injectMeta(await next(), url);
  }

  if (siteType === 'sub') {
    const allowedDirs = currentSite.dirs;
    const primaryDir = allowedDirs[0];

    // 职员站鉴权已在第 3 步完成（必须早于 COMMON 放行，否则 /users 会被漏掉）。
    // 这里不要再判一次：重复判断容易出现两处规则不一致。

    // 请求的本身就是子站目录，直接放行
    for (const dir of allowedDirs) {
      if (path === `/${dir}` || path.startsWith(`/${dir}/`)) {
        // 草稿目录保持公开。
        //
        // 这里曾加过 canReadDraft（作者/管理员/站长）—— 已经回退。
        // 沙盒站的草稿是公开作品展示，游客应当能点开任意一篇查看；
        // 加鉴权会让展示区变成"看得到列表、点开全是 403"。
        //
        // 注意：未发布内容因此对所有人可读。这是有意的取舍，
        // 不是疏漏 —— 草稿在沙盒站上本来就是给审核员与读者看的。
        return await injectMeta(await next(), url);
      }
    }

    // 其他路径重写至主目录
    const rewritten =
      path === '/' ? `/${primaryDir}/` : `/${primaryDir}${path.replace(/\.html?$/i, '')}`;

    const newUrl = new URL(request.url);
    newUrl.pathname = rewritten;
    return await injectMeta(await context.next(new Request(newUrl.toString(), request)), newUrl);
  }

  // 6. 未知域名返回 404
  return render404(context, request);
}
