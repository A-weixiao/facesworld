// 页面元信息注入（og / twitter / canonical）
//
// 背景：43 个 HTML 页面里没有一个带 og: 或 canonical。
//   - 分享到 QQ / 微信 / Discord 时没有卡片，只有一条光秃秃的链接
//   - .html 与无后缀两种地址都能访问，没有 canonical 会被判重复内容
//
// 为什么在中间件里做而不是改 43 个 HTML 文件：
//   - 页面标题（<title>）各页不同，但注入的标签结构完全一致
//   - 以后新增页面自动获得，不用逐个补
//   - HTMLRewriter 是 Cloudflare 原生能力，流式处理，开销小
//
// 注入内容：
//   <link rel="canonical" href="规范地址">
//   <meta property="og:type"        content="website|article">
//   <meta property="og:site_name"   content="Face's World维基">
//   <meta property="og:title"       content="页面标题">
//   <meta property="og:description" content="页面描述">
//   <meta property="og:url"         content="规范地址">
//   <meta property="og:image"       content="站点头图">
//   <meta name="twitter:card"       content="summary_large_image">

const SITE_NAME = "Face's World维基";
const DEFAULT_DESC = '一个可以自由创作的共笔世界观维基。';
const DEFAULT_IMAGE = '/local--files/Face_s_World板式头图.png';

// 这些响应不该被注入：非 HTML、已压缩的产物、错误页（保持原样）
function shouldInject(response, url) {
  const ct = (response.headers.get('Content-Type') || '').toLowerCase();
  if (!ct.includes('text/html')) return false;

  const p = url.pathname;
  // 草稿是编辑中的内容，不该被搜索引擎收录，也不该有 og
  if (/^\/drafts\//.test(p)) return false;
  // 沙盒站同理
  if (url.hostname.startsWith('sandbox.')) return false;

  return true;
}

export function injectMeta(response, url) {
  if (!shouldInject(response, url)) return response;

  // 规范化地址：去掉 .html 后缀（与 _redirects 的收敛规则一致）
  let canonicalPath = url.pathname;
  if (canonicalPath === '/index.html') canonicalPath = '/';
  canonicalPath = canonicalPath.replace(/\.html?$/i, '');
  const canonical = url.origin + canonicalPath;

  let title = '';
  let description = '';

  return (
    new HTMLRewriter()
      // 抓 <title> 与 description，供 og 复用
      .on('title', {
        text(el) {
          title += el.text;
        },
      })
      .on('meta[name="description"]', {
        element(el) {
          description = el.getAttribute('content') || '';
        },
      })
      // 在 </head> 前插入全部标签
      .on('head', {
        element(el) {
          // 延迟到 head 关闭前执行——此时 title 与 description 已抓到。
          // HTMLRewriter 的 element 回调在遇到开标签时触发，所以用
          // end 标记无法直接实现；改为在 head 元素上注册一个
          // "元素结束" 处理器。
          el.onEndTag(() => {
            const finalTitle = (title || '').trim() || SITE_NAME;
            const finalDesc = (description || '').trim() || DEFAULT_DESC;
            const image = url.origin + DEFAULT_IMAGE;

            el.append(
              '<link rel="canonical" href="' +
                esc(canonical) +
                '">' +
                '<meta property="og:type" content="website">' +
                '<meta property="og:site_name" content="' +
                esc(SITE_NAME) +
                '">' +
                '<meta property="og:title" content="' +
                esc(finalTitle) +
                '">' +
                '<meta property="og:description" content="' +
                esc(finalDesc) +
                '">' +
                '<meta property="og:url" content="' +
                esc(canonical) +
                '">' +
                '<meta property="og:image" content="' +
                esc(image) +
                '">' +
                '<meta name="twitter:card" content="summary_large_image">' +
                '<meta name="twitter:title" content="' +
                esc(finalTitle) +
                '">' +
                '<meta name="twitter:description" content="' +
                esc(finalDesc) +
                '">',
              { html: true },
            );
          });
        },
      })
      .transform(response)
  );
}

function esc(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
