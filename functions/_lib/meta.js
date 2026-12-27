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
const BOOT_INLINE_HASHES = [
  "'sha256-1twZlGv0EMXqiAEFnBsQ0fHBybmWXA+nFW4QyRK+Bxc='",
  "'sha256-Cy/+ndeGdpJlHwGKqNnN94Mq7TKLO/R3UNcifBczxWE='",
];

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
 * @param {string} [canonicalOverride]
 *   显式的 canonical 路径（不带 origin），省略时按 url.pathname 推导。
 *   用途见下面 canonical 一段的注释 —— 内部重写的页面必须传它，
 *   否则 canonical 会指向重写后的地址。
 * @returns {Response}
 */
export async function injectMeta(response, url, canonicalOverride) {
  const inject = shouldInject(response, url);
  const draftPage = /^\/drafts\//.test(url.pathname);
  const contentType = (response.headers.get('Content-Type') || '').toLowerCase();
  if (!contentType.includes('text/html')) return response;
  if (draftPage && !inject) return addScriptPolicy(response, url);

  let html;
  try {
    html = await response.clone().text();
  } catch (e) {
    // 读取失败就原样返回，不能因为注入失败而让页面挂掉
    return response;
  }

  const restrictScripts = draftPage || /<!--\s*EDIT_START\s*-->/i.test(html);
  if (!inject) {
    return restrictScripts ? addScriptPolicy(response, url) : response;
  }

  // 已经注过就不再重复（避免中间件多次进入时叠加）
  if (html.indexOf('rel="canonical"') !== -1) {
    return rebuild(html, response, url, restrictScripts);
  }

  // 规范化地址：去掉 .html 后缀，与 _redirects 的收敛规则一致
  //
  // ⚠️ canonical 必须是**用户看到的那个地址**，不是内部重写后的地址。
  //
  // 反例（修之前的行为）：主站 /tutorial 重写到 /sandbox/tutorial.html
  // 之后才调 injectMeta，且传的是重写后的 URL，于是生成
  //   <link rel="canonical" href="https://…/sandbox/tutorial">
  // 而 robots.txt 写着 `Disallow: /sandbox/` —— canonical 指向一个被禁止
  // 抓取的地址。Google 的规则是"canonical 指向 disallow 的 URL 时忽略它"，
  // 结果这个页面没有任何有效 canonical，与 /sandbox/tutorial 构成重复内容。
  //
  // 而 /tutorial 是 sitemap 里的入口、也是创作者教程的唯一主站地址，
  // 这条对整个新手引导的收录都有影响。所以重写时显式传 canonicalOverride，
  // 让它等于用户请求的原路径。
  let canonicalPath;
  if (canonicalOverride) {
    canonicalPath = canonicalOverride;
  } else {
    canonicalPath = url.pathname;
    if (canonicalPath === '/index.html') canonicalPath = '/';
    canonicalPath = canonicalPath.replace(/\.html?$/i, '');
  }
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
  // 图标统一在这里注入，且**只用 SVG**。
  //
  // 为什么不逐页面写 <link>：站点有 40 多个手写页面，人工维护必漏；
  // 而且之前每个页面都硬编码了 PNG 引用，与这里注入的标签重复，
  // head 里会出现两组 rel="icon"，浏览器实际用的是最后那组 —— 导致
  // "改了 favicon 但页面显示旧图标"。
  //
  // 为什么不要 PNG/ICO 兜底：
  //   · SVG favicon 从 2021 年起被所有现代浏览器支持（Chrome 80+、
  //     Firefox 41+、Safari 15+）
  //   · 矢量图标在任何 DPI 下都清晰，PNG 要么糊要么要备多份
  //   · 一份 SVG 只有 300 字节，比 512×512 的 PNG 小 30 倍
  //
  // 仍保留 apple-touch-icon：iOS 的"添加到主屏幕"只认 PNG，
  // 这是平台限制，不是我们可以选的。
  const iconTags =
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

  return rebuild(out, response, url, restrictScripts);
}

// 用修改后的 HTML 构造新响应，保留原状态码与其余头
function rebuild(html, original, url, restrictScripts) {
  // 304 / 204 不能带 body，用它们的状态码构造 Response 会抛
  //   TypeError: Response constructor: Invalid response status code 304
  //
  // 这条路径**每个条件请求都会撞**：injectMeta 在根中间件的公共资源分支
  // 上被调用（/css/*、/js/*、/fonts/* …），浏览器缓存热了之后就会发
  // If-None-Match，静态服务回 304，这里随即炸成 500。
  //
  // 而且它先于维护开关的 withBypassCookie 执行 —— 排查时容易被误判成
  // 维护模块的问题（我一开始就判断错了）。
  //
  // 304 本来就没有正文可注入 meta，原样返回是正确的。
  if (original.status === 304 || original.status === 204) return original;

  const headers = new Headers(original.headers);
  // 内容变了，长度必须重算，否则浏览器会截断
  headers.delete('Content-Length');
  // 去掉可能残留的压缩标记——body 已是解码后的文本
  headers.delete('Content-Encoding');
  headers.delete('ETag');

  if (restrictScripts) {
    appendScriptPolicy(headers, url);
  }

  return new Response(html, {
    status: original.status,
    statusText: original.statusText,
    headers: headers,
  });
}

function addScriptPolicy(response, url) {
  if (response.status === 304 || response.status === 204) return response;
  const headers = new Headers(response.headers);
  appendScriptPolicy(headers, url);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: headers,
  });
}

function appendScriptPolicy(headers, url) {
  headers.append(
    'Content-Security-Policy',
    'script-src ' +
      url.origin +
      '/js/ ' +
      BOOT_INLINE_HASHES.join(' ') +
      "; object-src 'none'; base-uri 'self'",
  );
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
