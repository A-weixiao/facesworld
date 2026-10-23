// ============================================================
// 根级 middleware：基于主域名动态解析子站
// ============================================================

const COMMON = /^\/(api\/|js\/|css\/|fonts\/|avatars\/|local--files\/|users(\/|$)|forum(\.html)?$|favicon[^\/]*\.(ico|png)$|apple-touch-icon\.png$|site\.webmanifest$|robots\.txt$|sitemap\.xml$|404\.html$)/;

// 子站配置表（只需配前缀和目录，无需配全域名）
const SUB_SITES = {
  'sandbox': { dirs: ['sandbox', 'drafts'] },
  'download': { dirs: ['download'] },
  'admin': { dirs: ['admin'] },
  'other': { dirs: ['other'] }
  // 以后加新子站，这里加一行即可
};

// 主站的黑名单目录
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

  // 防止内部 404 死循环
  if (request.headers.get('x-internal-404') === '1') return next();

  const url = new URL(request.url);
  const host = url.hostname;
  const path = url.pathname;

  // 1. 确定基础域名 (Base Domain)
  // 如果后台配了 BASE_DOMAIN 就用后天的；否则（如本地预览）用硬编码兜底
  const baseDomain = env.BASE_DOMAIN || 'facesworld.gn0.cc';

  // 2. 识别当前是主站还是哪个子站
  let currentSite = null;
  let siteType = 'unknown';

  if (host === baseDomain) {
    siteType = 'main';
  } else if (host.endsWith('.' + baseDomain)) {
    // 提取前缀，例如 sandbox.facesworld.gn0.cc -> sandbox
    const prefix = host.replace('.' + baseDomain, '');
    if (SUB_SITES[prefix]) {
      siteType = 'sub';
      currentSite = { prefix, ...SUB_SITES[prefix] };
    }
  } else if (host.endsWith('.pages.dev') || host === 'localhost' || host.startsWith('127.0.0.1')) {
    // 兼容 Cloudflare 预览环境和本地开发环境
    // 这里默认把预览/本地环境当主站处理
    siteType = 'main';
  }

  // 3. 主站逻辑
  if (siteType === 'main') {
    // 拦截主站的敏感目录
    for (const dir of MAIN_EXCLUDES) {
      if (path === `/${dir}` || path === `/${dir}/` || path.startsWith(`/${dir}/`)) {
        return render404(context, request);
      }
    }
  }
  // 4. 子站逻辑
  else if (siteType === 'sub') {
    const allowedDirs = currentSite.dirs;
    const primaryDir = allowedDirs[0]; // 第一个是主目录

    // 放行白名单目录
    for (const dir of allowedDirs) {
      if (path === `/${dir}` || path.startsWith(`/${dir}/`)) {
        return next();
      }
    }
    
    // 其他请求重写到主目录下
    // 保留原 path（含 .html），不依赖 Pages 的 clean URL 行为。
    // 例：/tutorial.html → /sandbox/tutorial.html；/tutorial → /sandbox/tutorial
    let rewritten;
    if (path === '/') {
      rewritten = `/${primaryDir}/`;
    } else {
      rewritten = `/${primaryDir}${path}`;
    }
    const newUrl = new URL(request.url);
    newUrl.pathname = rewritten;
    return context.next(new Request(newUrl.toString(), request));
  }
  // 5. 未知域名一律 404
  else {
    return render404(context, request);
  }

  // 6. 公共资源放行
  if (COMMON.test(path)) {
    return next();
  }

  return next();
}