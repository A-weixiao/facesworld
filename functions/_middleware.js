// 根级中间件：基于主域名动态解析子站
// 职责：识别请求属于主站还是子站，并对子站请求做路径重写
//
// 域名规则：
//   <baseDomain>            主站
//   <prefix>.<baseDomain>   子站（prefix 见 SUB_SITES）
//   其他域名                 返回 404
//
// 子站重写规则：
//   请求 /sandbox 前缀的路径直接放行
//   其余路径重写为 /<主目录>/<原路径>
//   例如 sandbox.<baseDomain>/tutorial → /sandbox/tutorial
//   该行为依赖 Pages 的 clean URL 能力（无扩展名请求自动匹配 .html）
//
// 换域名时的操作：
//   1. 在 Cloudflare Pages 环境变量中设置 BASE_DOMAIN
//   2. 如需额外合法来源（自定义域名），设置 ALLOWED_ORIGINS，
//      格式为逗号分隔的完整 origin
//   3. 前端同步修改 js/config.js

const COMMON = /^\/(api\/|js\/|css\/|fonts\/|avatars\/|local--files\/|users(\/|$)|forum(\.html)?$|favicon[^\/]*\.(ico|png)$|apple-touch-icon\.png$|site\.webmanifest$|robots\.txt$|sitemap\.xml$|404\.html$)/;

// 子站配置。仅需配置前缀与目录，无需配置完整域名。
// 新增子站时，在此表中追加一行，并同步更新 js/config.js 与
// js/layout-sites.js。
const SUB_SITES = {
  'sandbox': { dirs: ['sandbox', 'drafts'] },
  'download': { dirs: ['download'] },
  'admin': { dirs: ['admin'] },
  'other': { dirs: ['other'] }
};

// 主站禁止访问的目录
const MAIN_EXCLUDES = ['sandbox', 'admin', 'drafts', 'download', 'other'];

// 合法来源列表
//
// 从环境变量 ALLOWED_ORIGINS 与 BASE_DOMAIN 构造。环境变量优先。
// 未设置 BASE_DOMAIN 时回退至硬编码主域名，仅为本地与首次部署提供
// 兜底，不作为生产依赖。
function getAllowedOrigins(env) {
  const list = [];

  if (env && env.ALLOWED_ORIGINS) {
    env.ALLOWED_ORIGINS.split(',').forEach(function(o) {
      const trimmed = o.trim();
      if (trimmed) list.push(trimmed);
    });
  }

  const base = (env && env.BASE_DOMAIN) || 'facesworld.gn0.cc';
  list.push('https://' + base);
  for (const prefix in SUB_SITES) {
    list.push('https://' + prefix + '.' + base);
  }

  return list;
}

// 通过内部标记触发 404 响应
//
// 将请求重写至不存在的路径，由 Pages 返回 404.html，同时把状态码
// 强制设为 404。x-internal-404 标记用于防止递归。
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

  // 防止内部 404 递归
  if (request.headers.get('x-internal-404') === '1') return next();

  const url = new URL(request.url);
  const host = url.hostname;
  const path = url.pathname;

  // 1. 确定基础域名
  const baseDomain = (env && env.BASE_DOMAIN) || 'facesworld.gn0.cc';

  // 2. 识别当前请求属于主站还是子站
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
    // 兼容 Cloudflare 预览环境与本地开发环境，按主站处理
    siteType = 'main';
  }

  // 3. 主站逻辑：拦截敏感目录
  if (siteType === 'main') {
    for (const dir of MAIN_EXCLUDES) {
      if (path === `/${dir}` || path === `/${dir}/` || path.startsWith(`/${dir}/`)) {
        return render404(context, request);
      }
    }
  }
  // 4. 子站逻辑
  else if (siteType === 'sub') {
    const allowedDirs = currentSite.dirs;
    const primaryDir = allowedDirs[0];

    // 白名单目录直接放行
    for (const dir of allowedDirs) {
      if (path === `/${dir}` || path.startsWith(`/${dir}/`)) {
        return next();
      }
    }

    // 其余路径重写至主目录。保留原路径，不主动去除 .html 扩展名，
    // 由 Pages 的 clean URL 能力处理无扩展名请求。
    // 例：/tutorial.html → /sandbox/tutorial.html
    //     /tutorial      → /sandbox/tutorial
    let rewritten = path === '/'
      ? `/${primaryDir}/`
      : `/${primaryDir}${path.replace(/\.html?$/i, '')}`;
    const newUrl = new URL(request.url);
    newUrl.pathname = rewritten;
    return context.next(new Request(newUrl.toString(), request));
  }
  // 5. 未知域名返回 404
  else {
    return render404(context, request);
  }

  // 6. 公共资源放行
  if (COMMON.test(path)) {
    return next();
  }

  return next();
}