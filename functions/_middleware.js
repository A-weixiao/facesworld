// ============================================================
// 根级 middleware：按 host 分发到不同"站点"
// ============================================================

// 所有站点共享的公共资源
const COMMON = /^\/(api\/|js\/|css\/|fonts\/|avatars\/|local--files\/|users(\/|$)|forum(\.html)?$|favicon[^\/]*\.(ico|png)$|apple-touch-icon\.png$|site\.webmanifest$|robots\.txt$|sitemap\.xml$|404\.html$)/;

const SITES = {
  'facesworld.gn0.cc': {
    envKey: 'MAIN_HOST',
    type: 'main',
    excludes: ['sandbox', 'drafts', 'download']
  },
  'sandbox.facesworld.gn0.cc': {
    envKey: 'SANDBOX_HOST',
    type: 'sub',
    dirs: ['sandbox', 'drafts']
  },
  'download.facesworld.gn0.cc': {
    envKey: 'DOWNLOAD_HOST',
    type: 'sub',
    dirs: ['download']
  }
};

function resolveSite(host, env) {
  for (const defaultHost in SITES) {
    const site = SITES[defaultHost];
    if (site.envKey && env[site.envKey] === host) return site;
  }
  return SITES[host] || null;
}

async function render404(context, request) {
  // 构造一个必然 404 的路径，让 Cloudflare 返回 404.html
  const url = new URL(request.url);
  url.pathname = '/__internal_never_exists_404__';
  
  const newReq = new Request(url.toString(), request);
  // 打上标记，防止再次进入 middleware 造成死循环
  newReq.headers.set('x-internal-404', '1');

  const resp = await context.next(newReq);
  return new Response(resp.body, {
    status: 404,
    headers: resp.headers
  });
}

export async function onRequest(context) {
  const { request, env, next } = context;

  // 【新增】内部 404 请求直接放行，避免死循环
  if (request.headers.get('x-internal-404') === '1') {
    return next();
  }

  const url = new URL(request.url);
  const host = url.host;
  const path = url.pathname;

  const site = resolveSite(host, env);

  // 1. 主站黑名单拦截
  if (site && site.type === 'main') {
    const excludes = site.excludes || [];
    for (let i = 0; i < excludes.length; i++) {
      const dir = excludes[i];
      if (path === '/' + dir ||
          path === '/' + dir + '/' ||
          path.indexOf('/' + dir + '/') === 0) {
        return render404(context, request);
      }
    }
  }

  // 2. 公共资源放行
  if (COMMON.test(path)) {
    return next();
  }

  // 【核心修改】未知域名一律 404（不再泄漏任何内容）
  if (!site) {
    return render404(context, request);
  }

  // 3. 主站其余请求放行
  if (site.type === 'main') {
    return next();
  }

  // 4. 子站处理
  if (site.type === 'sub') {
    const allowedDirs = site.dirs || [];
    const primaryDir = allowedDirs[0];

    for (let i = 0; i < allowedDirs.length; i++) {
      const dir = allowedDirs[i];
      const dirPrefix = '/' + dir;
      if (path === dirPrefix || path.indexOf(dirPrefix + '/') === 0) {
        return next();
      }
    }

    let rewritten;
    if (path === '/' || path === '') {
      rewritten = '/' + primaryDir + '/';
    } else {
      const stripped = path.replace(/\.html?$/i, '');
      rewritten = '/' + primaryDir + stripped;
    }

    const newUrl = new URL(request.url);
    newUrl.pathname = rewritten;
    return context.next(new Request(newUrl.toString(), request));
  }

  return next();
}