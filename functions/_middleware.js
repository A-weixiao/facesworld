// 根级 middleware：按 host 分流
//   facesworld.gn0.cc           → 主站
//   sandbox.facesworld.gn0.cc   → 沙盒站（根路径重写到 /sandbox.html）

const DEFAULT_SANDBOX_HOST = 'sandbox.facesworld.gn0.cc';
const DEFAULT_MAIN_HOST    = 'facesworld.gn0.cc';

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const host = url.host;

  const sandboxHost = env.SANDBOX_HOST || DEFAULT_SANDBOX_HOST;
  const mainHost    = env.MAIN_HOST    || DEFAULT_MAIN_HOST;

  if (host === sandboxHost) {
    // 根路径 → /sandbox/（内部重写，地址栏保持 /）
    if (url.pathname === '/' || url.pathname === '') {
      url.pathname = '/sandbox/';
      return context.env.ASSETS.fetch(new Request(url.toString(), request));
    }

    // 沙盒站白名单：只放行沙盒相关路径
    const ALLOW = /^\/(sandbox(\/|$)|forum|drafts\/|api\/|js\/|css\/|fonts\/|local--files\/|favicon\.ico|robots\.txt)/;
    if (!ALLOW.test(url.pathname)) {
      return Response.redirect('https://' + mainHost + url.pathname + url.search, 302);
    }
  }

  if (host === mainHost) {
    // 主站访问沙盒的任何入口 → 跳去沙盒域名
    if (url.pathname === '/sandbox' ||
        url.pathname === '/sandbox/' ||
        url.pathname === '/sandbox/index.html' ||
        url.pathname === '/sandbox.html') {
      return Response.redirect('https://' + sandboxHost + '/', 301);
    }
  }

  return next();
}