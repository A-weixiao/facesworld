// 根级 middleware：严格分隔主站和沙盒站
//
//   facesworld.gn0.cc          → 主站（禁 sandbox/ 和 drafts/）
//   sandbox.facesworld.gn0.cc  → 沙盒站（只放 sandbox/ drafts/ forum 通用资源）
//
// 越界访问 → 404（不跳转）

const DEFAULT_SANDBOX_HOST = 'sandbox.facesworld.gn0.cc';
const DEFAULT_MAIN_HOST    = 'facesworld.gn0.cc';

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

  const sandboxHost = env.SANDBOX_HOST || DEFAULT_SANDBOX_HOST;
  const mainHost    = env.MAIN_HOST    || DEFAULT_MAIN_HOST;

  // ===== 沙盒站 =====
  if (host === sandboxHost) {
    // 通用资源直接放行（API、静态文件、论坛、用户页、图片目录、草稿…）
    //   favicon[^\/]*\.(ico|png)$ 放行 favicon.ico / favicon-32x32.png / favicon-16x16.png
    //   apple-touch-icon\.png$    放行 iOS 主屏图标
    //   site\.webmanifest$        放行 PWA 声明
    const GENERIC = /^\/(api\/|js\/|css\/|fonts\/|avatars\/|local--files\/|users(\/|$)|forum(\.html)?$|favicon[^\/]*\.(ico|png)$|apple-touch-icon\.png$|site\.webmanifest$|robots\.txt$|404\.html$|drafts\/|sandbox(\/|$))/;
    if (GENERIC.test(url.pathname)) {
      return next();
    }

    // 其他路径 → 内部重写到 /sandbox/ 下
    //   /tutorial         → /sandbox/tutorial      （命中 /sandbox/tutorial.html）
    //   /tutorial.html    → /sandbox/tutorial
    //   /local--files     → /sandbox/local--files
    // 如果 /sandbox/ 下没有这个文件 → CF Pages 自动 404
    let rewritten;
    if (url.pathname === '/' || url.pathname === '') {
      rewritten = '/sandbox/';
    } else {
      const stripped = url.pathname.replace(/\.html?$/i, '');
      rewritten = '/sandbox' + stripped;
    }

    const newUrl = new URL(request.url);
    newUrl.pathname = rewritten;
    return context.next(new Request(newUrl.toString(), request));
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