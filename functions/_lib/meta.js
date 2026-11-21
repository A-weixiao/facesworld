// 页面元信息注入（og / twitter / canonical）
//
// 背景：43 个 HTML 页面里没有一个带 og: 或 canonical。
//   - 分享到 QQ / 微信 / Discord 时没有卡片，只有一条光秃秃的链接
//   - .html 与无后缀两种地址都能访问，没有 canonical 会被判重复内容
//
// 为什么在中间件里做而不是改 43 个 HTML 文件：
//   - 注入的标签结构完全一致，只有 title/description 不同
//   - 以后新增页面自动获得，不用逐个补
//   - HTMLRewriter 是 Cloudflare 原生能力，流式处理，开销小
//
// 实现要点：
//   HTMLRewriter 的回调是流式的，head 的 element 回调在遇到 <head> 开
//   标签时就触发，此时还读不到 <title>。所以不能"抓到标题再注入"。
//
//   做法是先整体读取响应的 HTML 文本，用正则取出 title 与 description，
//   拼好标签后再用 HTMLRewriter 注入到 </head> 之前。响应体不大（首页
//   约 13KB），一次性读取完全可以接受，且比流式方案的可靠性高得多。

const SITE_NAME = "Face's World维基";
const DEFAULT_DESC = '一个可以自由创作的共笔世界观维基。';
const DEFAULT_IMAGE = '/local--files/Face_s_World板式头图.png';

// 这些响应不注入
function shouldInject(response, url) {
  const ct = (response.headers.get('Content-Type') || '').toLowerCase();
  if (!ct.includes('text/html')) return false;

  const p = url.pathname;
  // 草稿是编辑中的内容，不该被搜索引擎收录
  if (/^\/drafts\//.test(p)) return false;
  // 沙盒站同理
  if (url.hostname.startsWith('sandbox.')) return false;

  return true;
}

/**
 * 给 HTML 响应注入 meta 标签。
 * @param {Response} response
 * @param {URL} url  当前请求地址（用于生成 canonical）
 * @returns {Response}
 */
export async function injectMeta(response, url) {
  if (!shouldInject(response, url)) return response;

  let html;
  try {
    html = await response.text();
  } catch (e) {
    // 读取失败就原样返回，不能因为注入失败而让页面挂掉
    return response;
  }

  // 已经注过就不再重复（避免中间件多次进入时叠加）
  if (html.indexOf('rel="canonical"') !== -1) {
    return rebuild(html, response);
  }

  // 规范化地址：去掉 .html 后缀，与 _redirects 的收敛规则一致
  let canonicalPath = url.pathname;
  if (canonicalPath === '/index.html') canonicalPath = '/';
  canonicalPath = canonicalPath.replace(/\.html?$/i, '');
  const canonical = url.origin + canonicalPath;

  // 提取标题
  let title = '';
  const tm = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (tm) title = decodeEntities(tm[1]).trim();

  // 提取 description
  let description = '';
  const dm = html.match(/<meta\s+name=["']description["']\s+content=["']([^"']*)["']/i);
  if (dm) description = decodeEntities(dm[1]).trim();

  const finalTitle = title || SITE_NAME;
  const finalDesc = description || DEFAULT_DESC;
  const image = url.origin + DEFAULT_IMAGE;

  const tags =
    '<link rel="canonical" href="' +
    esc(canonical) +
    '">\n' +
    '<meta property="og:type" content="website">\n' +
    '<meta property="og:site_name" content="' +
    esc(SITE_NAME) +
    '">\n' +
    '<meta property="og:title" content="' +
    esc(finalTitle) +
    '">\n' +
    '<meta property="og:description" content="' +
    esc(finalDesc) +
    '">\n' +
    '<meta property="og:url" content="' +
    esc(canonical) +
    '">\n' +
    '<meta property="og:image" content="' +
    esc(image) +
    '">\n' +
    '<meta name="twitter:card" content="summary_large_image">\n' +
    '<meta name="twitter:title" content="' +
    esc(finalTitle) +
    '">\n' +
    '<meta name="twitter:description" content="' +
    esc(finalDesc) +
    '">\n';

  // 插到 </head> 之前。用字符串拼接而非 HTMLRewriter：
  // 手写站点的 head 结构可控，且已经完整读取了内容，直接插入最简单可靠。
  //
  // 图标在这里统一注入，而不是逐个 HTML 文件加 <link>：
  // 站点有 40 多个手写页面，靠人工维护必然会漏（新增页面也会忘）。
  // 这里注入的是**矢量图标**，同一份 logo.svg 生成的 PNG/ICO 由
  // facesworld-exe/editor/build-icons.mjs 负责，页面不必各管一份。
  //
  // 顺序有讲究：浏览器取最后一个"能理解的" rel="icon"。
  //   - 支持 SVG 的浏览器（现代 Chrome/Edge/Firefox）用 svg
  //   - 不支持的会跳过 svg，落到后面的 ico
  // 所以 svg 放最后，ico 放前面兜底。
  const iconTags =
    '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">\n' +
    '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">\n' +
    '<link rel="icon" type="image/x-icon" href="/favicon.ico">\n' +
    '<link rel="icon" type="image/svg+xml" href="/favicon.svg">\n' +
    '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">\n';

  const allTags = iconTags + tags;

  let out;
  if (/<\/head>/i.test(html)) {
    out = html.replace(/<\/head>/i, allTags + '</head>');
  } else {
    // 没有 head（罕见），插到 <body 之前
    out = html.replace(/<body/i, '<head>' + allTags + '</head><body');
  }

  return rebuild(out, response);
}

// 用修改后的 HTML 构造新响应，保留原状态码与其余头
function rebuild(html, original) {
  const headers = new Headers(original.headers);
  // 内容变了，长度必须重算，否则浏览器会截断
  headers.delete('Content-Length');
  // 去掉可能残留的压缩标记——body 已是解码后的文本
  headers.delete('Content-Encoding');
  headers.delete('ETag');

  return new Response(html, {
    status: original.status,
    statusText: original.statusText,
    headers: headers,
  });
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&');
}

function esc(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
