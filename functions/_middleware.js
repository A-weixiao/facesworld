// 根级中间件：基于主域名动态解析子站
// 职责：识别请求属于主站还是子站，并对子站请求做路径重写

const COMMON = /^\/(api\/|js\/|css\/|fonts\/|avatars\/|local--files\/|users(\/|$)|forum(\.html)?$|favicon[^\/]*\.(ico|png)$|apple-touch-icon\.png$|site\.webmanifest$|robots\.txt$|sitemap\.xml$|404\.html$)/;

const SUB_SITES = {
  'sandbox': { dirs: ['sandbox', 'drafts'] },
  'download': { dirs: ['download'] },
  'admin': { dirs: ['admin'] },
  'other': { dirs: ['other'] }
};

const MAIN_EXCLUDES = ['sandbox', 'admin', 'drafts', 'download', 'other'];

function render404(context, request) {
  const url = new URL(request.url);
  url.pathname = '/__internal_never_exists_404__';
  const newReq = new Request(url.toString(), request);
  newReq.headers.set('x-internal-404', '1');
  return context.next(newReq).then(resp => {
    return new Response(resp.body, { status: 404, headers: resp.headers });
  });
}

export async function onRequest(context) {
  const { request, env, next } = context;

  // 1. 防止内部 404 递归
  if (request.headers.get('x-internal-404') === '1') return next();

  const url = new URL(request.url);
  const host = url.hostname;
  const path = url.pathname;

  // 2. 公共资源放行（必须放在路由重写前面）
  // 这样不管在哪个子站，请求 /css/ 或 /js/ 都会正确指向根目录的资源
  if (COMMON.test(path)) {
    return next();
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
        return render404(context, request);
      }
    }
    return next();
  }
  
  // 6. 子站逻辑
  if (siteType === 'sub') {
    const allowedDirs = currentSite.dirs;
    const primaryDir = allowedDirs[0];

    // 请求的本身就是子站目录（如 /sandbox/xxx），直接放行
    for (const dir of allowedDirs) {
      if (path === `/${dir}` || path.startsWith(`/${dir}/`)) {
        return next();
      }
    }

    // 其他路径重写至主目录
    let rewritten = path === '/'
      ? `/${primaryDir}/`
      : `/${primaryDir}${path.replace(/\.html?$/i, '')}`;
      
    const newUrl = new URL(request.url);
    newUrl.pathname = rewritten;
    return context.next(new Request(newUrl.toString(), request));
  }

  // 7. 未知域名返回 404
  return render404(context, request);
}