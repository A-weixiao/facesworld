// 根级 middleware：严格分隔主站和沙盒站
//
//   facesworld.gn0.cc          → 主站（禁 sandbox/ 和 drafts/）
//   sandbox.facesworld.gn0.cc  → 沙盒站（只放 sandbox/ drafts/ forum 通用资源）
//
// 越界访问 → 404（不跳转）

const DEFAULT_SANDBOX_HOST = 'sandbox.facesworld.gn0.cc';
const DEFAULT_MAIN_HOST    = 'facesworld.gn0.cc';

// 沙盒域名白名单
//   /sandbox/        沙盒内容（含 tutorial.html、local--files.html、index.html）
//   /drafts/         草稿预览
//   /forum           讨论区
//   /local--files/   静态图片目录（在沙盒页面里也要能看图）
//   /api/ /js/ /css/ /fonts/ /favicon.ico /robots.txt   通用资源
//   /404.html        404 页面
const SANDBOX_ALLOW = /^\/(sandbox(\/|$)|drafts\/|forum(\.html)?$|local--files\/|api\/|js\/|css\/|fonts\/|favicon\.ico$|robots\.txt$|404\.html$)/;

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