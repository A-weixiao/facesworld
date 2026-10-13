// 根级 middleware：严格分隔主站和沙盒站
//
//   facesworld.gn0.cc          → 主站（禁 sandbox/ 和 drafts/）
//   sandbox.facesworld.gn0.cc  → 沙盒站（只放 sandbox/ drafts/ forum 通用资源）
//
// 越界访问 → 404（不跳转）

const DEFAULT_SANDBOX_HOST = 'sandbox.facesworld.gn0.cc';
const DEFAULT_MAIN_HOST    = 'facesworld.gn0.cc';

// 沙盒站可访问的路径
//   /sandbox/        沙盒入口（含 /sandbox/ 目录）
//   /drafts/         草稿预览
//   /forum           讨论区（主站和沙盒都要用）
//   /api/ /js/ /css/ /fonts/ /local--files/  通用资源
//   /favicon.ico /robots.txt
const SANDBOX_ALLOW = /^\/(sandbox(\/|$)|drafts\/|forum(\.html)?$|tutorial(\.html)?$|local--files(\.html)?(\/|$)|api\/|js\/|css\/|fonts\/|favicon\.ico$|robots\.txt$)/;

async function render404(context, request) {
  try {
    const url = new URL(request.url);
    url.pathname = '/404.html';
    const resp = await context.env.ASSETS.fetch(new Request(url.toString(), request));
    return new Response(resp.body, {
      status: 404,
      headers: resp.headers
    });
  } catch (e) {
    return new Response('404 Not Found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const host = url.host;

  const sandboxHost = env.SANDBOX_HOST || DEFAULT_SANDBOX_HOST;
  const mainHost    = env.MAIN_HOST    || DEFAULT_MAIN_HOST;

  // ===== 沙盒站 =====
  if (host === sandboxHost) {
    // 根路径 → /sandbox/ 内部重写（地址栏保持 /）
    if (url.pathname === '/' || url.pathname === '') {
      url.pathname = '/sandbox/';
      return context.env.ASSETS.fetch(new Request(url.toString(), request));
    }

    // 不在白名单 → 404
    if (!SANDBOX_ALLOW.test(url.pathname)) {
      return render404(context, request);
    }
  }

  // ===== 主站 =====
  if (host === mainHost) {
    // 禁止沙盒内容
    if (url.pathname === '/sandbox' ||
        url.pathname === '/sandbox/' ||
        url.pathname === '/sandbox.html' ||
        url.pathname.indexOf('/sandbox/') === 0 ||
        url.pathname.indexOf('/drafts/') === 0) {
      return render404(context, request);
    }
  }

  return next();
}