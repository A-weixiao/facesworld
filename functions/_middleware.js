// ============================================================
// 根级 middleware：按 host 分发到不同"站点"
//
// 设计原则：
//   · COMMON —— 所有站点共享的资源（一次定义，全站复用）
//   · SITES  —— 每个站点一行配置
//
// 加新站点只要在 SITES 里加一行 + 取消注释，middleware 逻辑不动。
//
// 站点类型：
//   main —— 主站。禁止访问子站目录（excludes 列表）
//   sub  —— 子站。目录内容是自己的全部内容；其他路径重写到 /{dir}/xxx
// ============================================================

// 所有站点共享的资源（任何域名下都直接放行）
//   /api/ /js/ /css/ /fonts/   代码与样式
//   /avatars/                   用户头像
//   /local--files/              站内图片目录
//   /users/                     用户主页
//   /forum                      讨论区
//   /favicon* /apple-touch-icon /site.webmanifest /robots.txt   站点元数据
//   /404.html                   错误页
//   drafts\/
const COMMON = /^\/(api\/|js\/|css\/|fonts\/|avatars\/|local--files\/|drafts\/|users(\/|$)|forum(\.html)?$|favicon[^\/]*\.(ico|png)$|apple-touch-icon\.png$|site\.webmanifest$|robots\.txt$|sitemap\.xml$|404\.html$)/;

// 站点配置
//   key      —— 默认 host
//   envKey   —— 环境变量名（覆盖 host，用于本地开发 / 预览环境）
//   type     —— 'main' 或 'sub'
//   excludes —— 仅 main 用：禁止访问的子目录名
//   dir      —— 仅 sub 用：子站对应的目录名
const SITES = {
  'facesworld.gn0.cc': {
    envKey: 'MAIN_HOST',
    type: 'main',
    excludes: ['sandbox', 'admin', 'drafts']
  },
  'sandbox.facesworld.gn0.cc': {
    envKey: 'SANDBOX_HOST',
    type: 'sub',
    dir: 'sandbox'
  }
  // 以后加 staff 站：取消下面注释，并在 Cloudflare 配 STAFF_HOST 环境变量
  // 'staff.facesworld.gn0.cc': {
  //   envKey: 'STAFF_HOST',
  //   type: 'sub',
  //   dir: 'staff'
  // }
};

// 按 host 找站点配置
function resolveSite(host, env) {
  // 环境变量覆盖优先（用于本地开发 / 预览环境）
  for (const defaultHost in SITES) {
    const site = SITES[defaultHost];
    if (site.envKey && env[site.envKey] === host) return site;
  }
  // 默认 host 匹配
  return SITES[host] || null;
}

// 渲染 404 页面
async function render404(context, request) {
  const url = new URL(request.url);
  url.pathname = '/__never_exists__404__';
  const resp = await context.next(new Request(url.toString(), request));
  return new Response(resp.body, {
    status: 404,
    headers: resp.headers
  });
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const host = url.host;
  const path = url.pathname;

  // 1. 先找站点配置
  const site = resolveSite(host, env);

  // 2. 主站优先拦截（必须在 COMMON 放行之前拦截 drafts 等子站内容）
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

  // 3. 通用资源直接放行（此时沙盒站访问 drafts 会被正常放行）
  if (COMMON.test(path)) {
    return next();
  }

  if (!site) return next();

  // 4. 主站后续处理
  if (site.type === 'main') {
    return next();
  }

  // 5. 子站
  if (site.type === 'sub') {
    const dir = site.dir;
    const dirPrefix = '/' + dir;

    // 已经在自己的目录内 —— 直接放行
    if (path === dirPrefix || path.indexOf(dirPrefix + '/') === 0) {
      return next();
    }

    // 其他路径 → 重写到 /{dir}/xxx
    //   /              → /{dir}/
    //   /tutorial      → /{dir}/tutorial
    //   /tutorial.html → /{dir}/tutorial
    let rewritten;
    if (path === '/' || path === '') {
      rewritten = dirPrefix + '/';
    } else {
      const stripped = path.replace(/\.html?$/i, '');
      rewritten = dirPrefix + stripped;
    }

    const newUrl = new URL(request.url);
    newUrl.pathname = rewritten;
    return context.next(new Request(newUrl.toString(), request));
  }

  return next();
}