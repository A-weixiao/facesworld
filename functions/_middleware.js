// 根级中间件：基于主域名动态解析子站
// 职责：识别请求属于主站还是子站，并对子站请求做路径重写

import { getUserFromRequest } from './_lib/auth.js';
import { injectMeta } from './_lib/meta.js';

// 子站通用资源。命中这里直接放行，不做子站路径重写。
//
// editor.html 也必须在这里：它介绍的是桌面编辑器，沙盒站的草稿页会跳
// 到 /editor.html?path=…，如果不在白名单，沙盒域名下会被重写成
// /sandbox/editor.html 而 404。
const COMMON =
  /^\/(api\/|js\/|css\/|fonts\/|avatars\/|local--files\/|users(\/|$)|forum(\.html)?$|editor(\.html)?$|favicon[^\/]*\.(ico|png)$|apple-touch-icon\.png$|site\.webmanifest$|robots\.txt$|sitemap\.xml$|404\.html$|403\.html$|rules\.html$|terms\.html$|privacy\.html$|policy-harassment\\.html$|policy-license\\.html$|policy-account\\.html$|policy-rating\\.html$)/;

const SUB_SITES = {
  sandbox: { dirs: ['sandbox', 'drafts'] },
  download: { dirs: ['download'] },
  admin: { dirs: ['admin'] },
  other: { dirs: ['other'] },
};

const MAIN_EXCLUDES = ['sandbox', 'admin', 'drafts', 'download', 'other'];

function render403(context, request) {
  const url = new URL(request.url);
  url.pathname = '/__internal_render_403__';
  const newReq = new Request(url.toString(), request);
  newReq.headers.set('x-internal-403', '1');
  return context.next(newReq).then((resp) => {
    return new Response(resp.body, { status: 403, headers: resp.headers });
  });
}

function render404(context, request) {
  const url = new URL(request.url);
  url.pathname = '/__internal_never_exists_404__';
  const newReq = new Request(url.toString(), request);
  newReq.headers.set('x-internal-404', '1');
  return context.next(newReq).then((resp) => {
    return new Response(resp.body, { status: 404, headers: resp.headers });
  });
}

export async function onRequest(context) {
  const { request, env, next } = context;

  // 1. 防止内部错误页递归
  if (
    request.headers.get('x-internal-404') === '1' ||
    request.headers.get('x-internal-403') === '1'
  ) {
    return next();
  }

  const url = new URL(request.url);
  const host = url.hostname;
  const path = url.pathname;

  // 2. 公共资源放行（必须放在路由重写前面）
  // 这样不管在哪个子站，请求 /css/ 或 /js/ 都会正确指向根目录的资源
  //
  // 这里也调用 injectMeta：它内部按 Content-Type 判断，非 HTML 直接原样
  // 返回，所以静态资源不会有额外开销。
  if (COMMON.test(path)) {
    return await injectMeta(await next(), url);
  }
  // 3. 确定基础域名
  const baseDomain = (env && env.BASE_DOMAIN) || 'facesworld.gn0.cc';

  // 4. 识别当前请求属于主站还是子站
  let currentSite = null;
  let siteType = 'unknown';

  if (host === baseDomain) {
    siteType = 'main';
  } else if (host.endsWith('.' + baseDomain)) {
    const prefix = host.replace('.' + baseDomain, '');
    if (SUB_SITES[prefix]) {
      siteType = 'sub';
      currentSite = { prefix, ...SUB_SITES[prefix] };
    }
  } else if (host.endsWith('.pages.dev') || host === 'localhost' || host.startsWith('127.0.0.1')) {
    siteType = 'main';
  }

  // 5. 主站逻辑：拦截敏感目录
  if (siteType === 'main') {
    for (const dir of MAIN_EXCLUDES) {
      if (path === `/${dir}` || path === `/${dir}/` || path.startsWith(`/${dir}/`)) {
        return render403(context, request);
      }
    }
    return await injectMeta(await next(), url);
  }

  if (siteType === 'sub') {
    const allowedDirs = currentSite.dirs;
    const primaryDir = allowedDirs[0];

    // --- 职员站终极防御 ---
    if (currentSite.prefix === 'admin') {
      // 1. 放行静态资源和 API
      if (path.startsWith('/api/') || path.match(/\.(css|js|woff2?|png|jpe?g|gif|svg|ico)$/i)) {
        return await injectMeta(await next(), url);
      }
      // 2. 拦截页面请求，校验权限
      const user = await getUserFromRequest(request, env);
      if (!user || (!user.is_admin && !user.is_owner)) {
        // 如果不是管理员，返回 403 页面
        return render403(context, request);
      }
    }

    // 请求的本身就是子站目录，直接放行
    for (const dir of allowedDirs) {
      if (path === `/${dir}` || path.startsWith(`/${dir}/`)) {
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

  // 7. 未知域名返回 404
  return render404(context, request);
}
