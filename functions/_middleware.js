// 根级中间件：基于主域名动态解析子站
// 职责：识别请求属于主站还是子站，并对子站请求做路径重写

import { getUserFromRequest } from './_lib/auth.js';
import { injectMeta } from './_lib/meta.js';
import { getDraft } from './_lib/drafts.js';

// 子站通用资源。命中这里直接放行，不做子站路径重写。
//
// editor.html 也必须在这里：它介绍的是桌面编辑器，沙盒站的草稿页会跳
// 到 /editor.html?path=…，如果不在白名单，沙盒域名下会被重写成
// /sandbox/editor.html 而 404。
const COMMON =
  /^\/(api\/|js\/|css\/|fonts\/|avatars\/|local--files\/|users(\/|$)|forum(\.html)?$|editor(\.html)?$|favicon[^\/]*\.(ico|png)$|apple-touch-icon\.png$|site\.webmanifest$|robots\.txt$|sitemap\.xml$|404\.html$|403\.html$|rules\.html$|terms\.html$|privacy\.html$|policy-harassment\.html$|policy-license\.html$|policy-account\.html$|policy-rating\.html$)/;

const SUB_SITES = {
  sandbox: { dirs: ['sandbox', 'drafts'] },
  download: { dirs: ['download'] },
  admin: { dirs: ['admin'] },
  other: { dirs: ['other'] },
};

const MAIN_EXCLUDES = ['sandbox', 'admin', 'drafts', 'download', 'other'];

/**
 * 判断当前请求方能否读取某个草稿文件。
 *
 * 规则与 /api/draft-content 的 checkDraftAuth 保持一致，改写在这里是因为
 * 静态路径（drafts/xxx.html）根本不经过 API 层 —— 两条入口必须有同一套规则，
 * 否则只要有一条忘了加校验，整个草稿目录就公开了。
 *
 * 放行条件：
 *   1. 请求的不是 .html（图片、CSS 等草稿附带的静态资源照常放行）
 *   2. 请求方是作者本人
 *   3. 请求方是管理员或站长
 *
 * 拿不到草稿记录（D1 里没有这条索引）时按拒绝处理 —— 宁可 403 也不误放。
 */
async function canReadDraft(env, path, user) {
  // 只保护 HTML。草稿引用的图片等资源不在 D1 索引里，
  // 也没有敏感内容，挡掉反而会让作者自己看不到预览图。
  if (!/\.html?$/i.test(path)) return true;

  if (!user) return false;
  if (user.is_owner || user.is_admin) return true;

  try {
    const draftPath = path.replace(/^\//, '');
    const rec = await getDraft(env, draftPath);

    // 索引里没有：可能是刚写入还没同步，也可能是路径拼错。
    // 这种情况下只有管理员能看（上面已放行），普通用户拒绝。
    if (!rec) return false;

    return rec.authorId != null && rec.authorId === user.id;
  } catch (e) {
    // D1 查询失败：保守拒绝。作者遇到问题可以找站长，
    // 但公开未发布内容是更严重的后果。
    console.warn('[middleware] 草稿鉴权查询失败:', e && e.message);
    return false;
  }
}

/**
 * 返回 403 页面。
 *
 * 原来的实现是把路径改写成 `/__internal_render_403__` 然后 `next()`，
 * 指望 Pages 对未知路径返回某个 "错误页" 再套上 403 状态码。
 *
 * 问题：全仓没有这个路由，Pages 对未知路径的默认行为是返回 403.html
 * 还是 404.html 取决于配置。若返回 404.html，用户看到的正文会写着
 * "404 页面不存在"，而状态码是 403 —— 自相矛盾，也没告诉用户真实原因。
 *
 * 现在改成自包含的静态 HTML：不依赖任何路由，正文与状态码一致。
 * 样式沿用站点的深色配色，体量约 1KB。
 */
/**
 * 是否是内部错误页派生出来的请求。
 *
 * 用路径而不是请求头：请求头客户端可伪造，路径虽然也可构造，但这两个
 * 前缀指向的是不存在的页面 —— 即使有人直接请求，得到的也是空 404，
 * 拿不到任何数据。而请求头的漏洞是"跳过全部鉴权直接读静态文件"。
 */
const INTERNAL_RENDER_PATHS = [
  '/__internal_render_403__',
  '/__internal_never_exists_404__',
];

function isInternalRenderPath(pathname) {
  return INTERNAL_RENDER_PATHS.includes(pathname);
}

function render403(context, request) {
  const html = `<!DOCTYPE html>
<html lang="zh-CN" data-theme="dark">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>无法访问 · Face's World维基</title>
<style>
  html,body{height:100%;margin:0}
  body{background:#0b0b0b;color:#c0c0c0;
    font-family:'Microsoft YaHei','PingFang SC',sans-serif;
    display:flex;align-items:center;justify-content:center;text-align:center}
  .box{max-width:520px;padding:40px 24px}
  .code{font-size:4rem;font-weight:bold;letter-spacing:10px;color:#d4d4d4;
    line-height:1;margin-bottom:20px;opacity:.85}
  .title{font-size:1.4rem;color:#d4d4d4;letter-spacing:5px;margin-bottom:18px;font-weight:normal}
  .desc{font-size:.92rem;line-height:1.9;color:#888}
  .path{display:inline-block;margin-top:16px;padding:3px 12px;font-size:.78rem;
    color:#777;background:#1a1a1a;border:1px solid #2a2a2a;border-radius:3px;
    word-break:break-all;line-height:1.6}
  a{display:inline-block;margin-top:26px;padding:9px 28px;background:#1a1a1a;
    color:#b0b0b0;border:1px solid #2a2a2a;border-radius:4px;
    text-decoration:none;font-size:.9rem;letter-spacing:2px}
  a:hover{background:#2d2d2d;color:#e0e0e0;border-color:#3a3a3a}
</style>
</head>
<body><div class="box">
  <div class="code">403</div>
  <div class="title">无法访问</div>
  <div class="desc">
    <p>这个页面没有公开，或者你没有访问权限。</p>
    <p>如果你认为这是误判，请联系站长。</p>
    <div class="path"></div>
  </div>
  <a href="/">返回首页</a>
</div>
<script>
  // 路径用 JS 填而不是服务端拼：避免把用户可控的 URL 直接写进 HTML
  // （虽然静态页不执行服务端模板，但少一处拼接就少一处犯错机会）
  var el = document.querySelector('.path');
  if (el) el.textContent = location.pathname + location.search;
</script>
</body></html>`;

  return new Response(html, {
    status: 403,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}

function render404(context, request) {
  const url = new URL(request.url);
  url.pathname = '/__internal_never_exists_404__';
  // 不再设 x-internal-404 头：递归保护改由 isInternalRenderPath 判断路径，
  // 用请求头会被客户端伪造（那正是刚修掉的绕过漏洞）。
  const newReq = new Request(url.toString(), request);
  return context.next(newReq).then((resp) => {
    return new Response(resp.body, { status: 404, headers: resp.headers });
  });
}

export async function onRequest(context) {
  const { request, env, next } = context;

  // 1. 防止内部错误页递归
  //
  // ⚠️ 这里**不能**用请求头做判断。
  //
  // 原实现是：
  //   if (request.headers.get('x-internal-404') === '1' || ...) return next();
  // 而请求头由客户端完全可控 —— 任何人执行
  //   curl -H 'x-internal-404: 1' https://.../drafts/xxx.html
  // 就会跳过本函数的**全部**路径检查（主站目录封禁、admin 站鉴权、
  // 草稿鉴权），直接落到 Pages 的静态文件服务。等于所有访问控制都可绕过。
  //
  // 现在改成只认内部派生的 URL 路径。路径同样出现在请求里，但这两个
  // 前缀是刻意构造的"永不存在的页面"：
  //   · 即使有人直接请求它，命中的也是 404，拿不到任何内容
  //   · 递归保护只需要保证"内部生成的请求不再被本函数处理"，
  //     用路径判断已经足够
  if (isInternalRenderPath(new URL(request.url).pathname)) {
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
        // --- 草稿目录的访问控制 ---
        //
        // 这是最容易被忽略的一处：drafts/ 是普通静态目录，Pages 会
        // 原样返回 drafts/xxx.html 的完整 HTML。而草稿是未发布内容，
        // 不该对陌生人可见。
        //
        // 之前只在 /api/draft-content 里做了作者校验 —— 但那只守住了
        // API 读，静态路径是另一条完全独立的入口，绕过了那道防线。
        //
        // 规则与 API 保持一致：作者本人、管理员、站长可读；其余 403。
        if (dir === 'drafts') {
          const user = await getUserFromRequest(request, env);
          const allowed = await canReadDraft(env, path, user);
          if (!allowed) {
            return render403(context, request);
          }
        }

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
