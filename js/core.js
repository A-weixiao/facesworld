// 前端核心命名空间
// 依赖：无
// 提供：window.fw 命名空间、HTML 转义、用户内容渲染、Markdown 渲染、
//       弹窗（fw.ui）、自定义下拉（fwSelect）、评级卡 Web Component、
//       域名推导（fw.getDomain）
//
// 本文件必须最先加载。其他前端模块均建立在 window.fw 之上。

(function M1_core() {
  'use strict';

  window.fw = window.fw || {};

  // ============================================================
  // XSS 工具
  // ============================================================

  // 白名单标签清洗。非白名单标签拆开保留子节点，剥除所有事件属性、
  // style、href 与 src。
  //
  // 仅用于极短场景（如标题）。用户长文本渲染请使用 renderUserContent。
  function sanitizeHtml(html) {
    const parser = new DOMParser();
    const doc = parser.parseFromString('<div>' + html + '</div>', 'text/html');
    const root = doc.body.firstChild;
    if (!root) return '';

    const allowed = { SPAN: 1, B: 1, I: 1, EM: 1, STRONG: 1, DEL: 1 };

    // 非白名单标签拆开保留子节点
    const all = root.querySelectorAll('*');
    const toUnwrap = [];
    for (let i = 0; i < all.length; i++) {
      if (!allowed[all[i].tagName]) toUnwrap.push(all[i]);
    }
    toUnwrap.forEach(function (el) {
      if (!el.parentNode) return;
      while (el.firstChild) el.parentNode.insertBefore(el.firstChild, el);
      el.parentNode.removeChild(el);
    });

    // 剥除事件属性与 style / href / src
    const kept = root.querySelectorAll('*');
    for (let j = 0; j < kept.length; j++) {
      const el = kept[j];
      const attrs = el.attributes;
      for (let k = attrs.length - 1; k >= 0; k--) {
        const name = attrs[k].name.toLowerCase();
        if (name.indexOf('on') === 0 || name === 'style' || name === 'href' || name === 'src') {
          el.removeAttribute(attrs[k].name);
        }
      }
    }

    return root.innerHTML;
  }

  // HTML 转义。
  //
  // 曾经这里有两个函数：esc() 和一个独立的 escapeAttr()，函数体逐字相同。
  // 两个名字、一份逻辑，改其中一个忘了另一个就是转义漏洞。而
  // window.fw.escapeAttr 本来就直接指向 esc，说明那个独立函数从没被
  // 真正需要过 —— 它只是被内部几处调用点引用着，删除时一并改成 esc()。
  //
  // 现在源码里只有 esc()；对外的 fw.escapeAttr 是它的别名，保证已有调用方
  // （content.js / page-actions.js / spa.js / 多个页面）不受影响。
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  window.fw.sanitizeHtml = sanitizeHtml;
  window.fw.esc = esc;
  // 别名：历史 API，多个页面直接用 fw.escapeAttr 转义属性值。
  // 语义与 esc 相同（都是转义 & < > " '），保留名字是为了不破坏调用方。
  window.fw.escapeAttr = esc;

  // 把标题里的 =) =( =| =∫ 转成内联表情 HTML
  function renderFaceInTitle(text) {
    const src = esc(String(text == null ? '' : text));
    return src.replace(/=(\)|\(|\||∫)/g, function (m, sym) {
      if (sym === ')') {
        return '<span class="face-icon face-smile"><span class="eq">=</span><span class="mouth">)</span></span>';
      }
      if (sym === '(') {
        return '<span class="face-icon face-smile"><span class="eq">=</span><span class="mouth">(</span></span>';
      }
      if (sym === '|') {
        return '<span class="face-icon face-smile"><span class="eq">=</span><span class="mouth">|</span></span>';
      }
      if (sym === '∫') {
        return '<span class="face-icon face-smile"><span class="eq">=</span><span class="mouth">∫</span></span>';
      }
      return m;
    });
  }
  window.fw.renderFaceInTitle = renderFaceInTitle;

  // ============================================================
  // 用户长文本渲染
  // ============================================================
  //
  // 转义后自动识别站内 / 站外 URL、站内图片、@提及、加粗、斜体、
  // 删除线与行内代码。
  //
  // 责任边界：
  //   长文本（评论、简介正文）   renderUserContent
  //   短文本与纯展示             esc
  //   HTML 属性值                escapeAttr
  //   用户自写 HTML              不处理（服务端白名单已过滤）
  //
  // 所有展示用户输入的位置必须使用三者之一。

  // URL 字符集：RFC 3986 允许的 ASCII 字符与百分号编码。
  // 不包含中文、全角标点与空格。
  const USER_CONTENT_URL_RE =
    /(https?:\/\/[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]+|\/(?:forum-images|local--files)\/[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]+)/g;

  // 尾部标点：匹配到这些字符时剥离并还原为文本
  const TRAILING_PUNCT_RE = /[.,;:!?）】》。，；：！？]$/;

  function renderUserContent(text) {
    const src = String(text == null ? '' : text);
    let out = esc(src);

    // 保护代码段 `code`
    const codeStore = [];
    out = out.replace(/`([^`\n]+)`/g, function (m, code) {
      codeStore.push(code);
      return '\uE000C' + (codeStore.length - 1) + '\uE000';
    });

    // 被拒绝的 Markdown 存入 rawStore，避免后续裸 URL 二次处理
    const rawStore = [];

    // 图片 ![alt](url)，仅允许站内图片
    out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, alt, url) {
      if (!/^\/(?:local--files|forum-images)\//.test(url)) {
        rawStore.push(m);
        return '\uE000R' + (rawStore.length - 1) + '\uE000';
      }
      const urlAttr = esc(url);
      return (
        '<a class="md-img-link" href="' +
        urlAttr +
        '">' +
        '<img src="' +
        urlAttr +
        '" alt="' +
        esc(alt) +
        '" loading="lazy" referrerpolicy="no-referrer">' +
        '</a>'
      );
    });

    // 链接 [text](url)
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, txt, url) {
      const isInternal = /^\/[a-z0-9_\-\/#?=&%]*$/.test(url);
      const isExternal = /^https?:\/\//i.test(url);

      // 站外图片链接不自动嵌入，原样保留
      const looksLikeImage = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)(\?[^\s]*)?$/i.test(url);

      if ((isExternal && looksLikeImage) || (!isInternal && !isExternal)) {
        rawStore.push(m);
        return '\uE000R' + (rawStore.length - 1) + '\uE000';
      }

      if (isExternal) {
        return (
          '<a href="' +
          esc(url) +
          '" target="_blank" rel="noopener noreferrer">' +
          txt +
          '</a>'
        );
      }
      return '<a href="' + esc(url) + '">' + txt + '</a>';
    });

    out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(^|[^*\w])\*([^*\n]+)\*(?=[^*\w]|$)/g, '$1<em>$2</em>');
    out = out.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');

    // @ 提及。前导不能为字母、数字、@ 或 /，避免 email 与 URL 中的
    // @ 被误判。
    // 链接用 UID：fw.userLink 查 roles.idsByUsername，查不到时退回
    // 用户名路径，服务端会 301 到 UID。
    out = out.replace(/(^|[^\w@\/])@([a-zA-Z0-9_]{3,20})/g, function (m, prefix, name) {
      const href =
        window.fw && window.fw.userLink
          ? window.fw.userLink(name)
          : '/users/' + encodeURIComponent(name);
      return prefix + '<a class="mention" href="' + href + '">@' + name + '</a>';
    });

    // 还原代码段
    out = out.replace(/\uE000C(\d+)\uE000/g, function (m, idx) {
      return '<code>' + (codeStore[parseInt(idx, 10)] || '') + '</code>';
    });

    // 保护已生成的 HTML 标签
    const tagStore = [];
    out = out.replace(/<a\b[^>]*>[\s\S]*?<\/a>|<img\b[^>]*\/?>/gi, function (m) {
      tagStore.push(m);
      return '\uE000T' + (tagStore.length - 1) + '\uE000';
    });

    // 裸 URL。尾部标点剥离后还原为文本。
    USER_CONTENT_URL_RE.lastIndex = 0;
    out = out.replace(USER_CONTENT_URL_RE, function (url) {
      let trailing = '';
      while (url.length > 1 && TRAILING_PUNCT_RE.test(url)) {
        trailing = url.slice(-1) + trailing;
        url = url.slice(0, -1);
      }

      const isExternal = /^https?:\/\//i.test(url);
      const isInternal = /^\/(?:forum-images|local--files)\//.test(url);
      if (!isExternal && !isInternal) return esc(url) + esc(trailing);

      const urlAttr = esc(url);
      const isImg =
        /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)(\?[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]*)?$/i.test(
          url,
        );

      let html;
      if (isImg) {
        html =
          '<a class="md-img-link" href="' +
          urlAttr +
          '">' +
          '<img src="' +
          urlAttr +
          '" alt="" loading="lazy" referrerpolicy="no-referrer">' +
          '</a>';
      } else if (isExternal) {
        html =
          '<a href="' +
          urlAttr +
          '" target="_blank" rel="noopener noreferrer">' +
          esc(url) +
          '</a>';
      } else {
        html = '<a href="' + urlAttr + '">' + esc(url) + '</a>';
      }
      return html + esc(trailing);
    });

    // 还原 HTML 标签
    out = out.replace(/\uE000T(\d+)\uE000/g, function (m, idx) {
      return tagStore[parseInt(idx, 10)] || '';
    });

    // 还原被拒绝的 Markdown（原样显示）
    out = out.replace(/\uE000R(\d+)\uE000/g, function (m, idx) {
      return rawStore[parseInt(idx, 10)] || '';
    });

    return out;
  }

  // ============================================================
  // Markdown 渲染（仅评论区）
  // ============================================================
  //
  // 依赖 vendor/marked.min.js 与 vendor/purify.min.js。未加载时
  // 回退至纯文本转义。
  //
  // 安全策略：marked 解析，DOMPurify 清洗。图片仅允许站内路径。
  // 外链自动添加 noopener。

  let MARKDOWN_READY = false;

  function setupMarkdown() {
    if (MARKDOWN_READY) return true;
    if (typeof window.marked === 'undefined') return false;
    if (typeof window.DOMPurify === 'undefined') return false;

    try {
      window.marked.setOptions({
        breaks: true,
        gfm: true,
        headerIds: false,
        mangle: false,
      });
    } catch (e) {}

    // DOMPurify hook：图片与链接二次白名单
    try {
      window.DOMPurify.addHook('afterSanitizeAttributes', function (node) {
        if (node.tagName === 'IMG') {
          const src = node.getAttribute('src') || '';
          if (!/^\/(?:local--files|forum-images)\//.test(src)) {
            if (node.parentNode) node.parentNode.removeChild(node);
          } else {
            node.setAttribute('loading', 'lazy');
            node.setAttribute('referrerpolicy', 'no-referrer');
          }
        }
        if (node.tagName === 'A') {
          const href = node.getAttribute('href') || '';
          if (/^https?:\/\//i.test(href)) {
            node.setAttribute('target', '_blank');
            node.setAttribute('rel', 'noopener noreferrer');
          }
        }
        // class 白名单：仅保留 MD_ALLOWED_CLASSES 中列出的类名。
        // 拆空格逐项查表后拼接。无合法类名时移除整个 class 属性。
        if (node.nodeType === 1 && node.hasAttribute && node.hasAttribute('class')) {
          const cls = (node.getAttribute('class') || '').trim();
          const keep = cls.split(/\s+/).filter(function (c) {
            return c && MD_ALLOWED_CLASSES[c];
          });
          if (keep.length) {
            node.setAttribute('class', keep.join(' '));
          } else {
            node.removeAttribute('class');
          }
        }
      });
    } catch (e) {}

    MARKDOWN_READY = true;
    return true;
  }

  const MD_ALLOWED_TAGS = [
    'p',
    'br',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'strong',
    'em',
    'del',
    'mark',
    'code',
    'pre',
    'blockquote',
    'ul',
    'ol',
    'li',
    'a',
    'img',
    'table',
    'thead',
    'tbody',
    'tr',
    'th',
    'td',
    'hr',
    'input',
    'span',
    'sup',
    'sub',
  ];

  const MD_ALLOWED_ATTR = ['href', 'src', 'alt', 'title', 'type', 'checked', 'disabled', 'class'];

  // class 白名单。当前仅用于消息中的"声明性小字"（如"由豆包ai生成"）。
  // 新增类名前需确认不会被冒充为 UI 元素（如 role-tag、acc-btn）。
  const MD_ALLOWED_CLASSES = {
    'md-note': 1,
  };

  // URI 白名单：仅拦截危险协议（javascript:、data:、vbscript: 等）。
  // 站内路径、相对路径、锚点、mailto、tel 放行。图片的严格白名单
  // 由上方 hook 单独处理。
  const MD_URI_REGEXP = /^(?:https?:\/\/|\/(?!\/)|#|mailto:|tel:)/i;

  function renderMarkdown(text) {
    let src = String(text == null ? '' : text);

    if (!setupMarkdown()) {
      return esc(src).replace(/\n/g, '<br>');
    }

    // 预处理 1：==高亮== 转占位符
    const highlights = [];
    src = src.replace(/==([^=\n]+)==/g, function (m, content) {
      highlights.push(content);
      return '\uE100HL' + (highlights.length - 1) + '\uE100';
    });

    // 预处理 2：裸站内图片路径转为 Markdown 图片语法
    //
    // 跳过已处于 ![](...) 或 [](...) 中的路径。若匹配位置前两个字符
    // 为 "]("，说明已在 Markdown 语法内，不做处理。
    src = src.replace(
      /(^|[\s。，、；：！？!?])?(\/(?:local--files|forum-images)\/[^\s@<>"'）】\)\]，。；！？]+)/g,
      function (m, pre, url, offset, full) {
        const before = full.slice(Math.max(0, offset - 2), offset);
        if (before === '](') return m;
        return (pre || '') + '![图片](' + url + ')';
      },
    );

    // 预处理 3：@提及 转为 Markdown 链接
    //
    // 先保护已有的 Markdown 链接，避免把 [@user](url) 中的 @user
    // 二次处理。
    const mdLinkStore = [];
    src = src.replace(/\[[^\]]+\]\([^)]+\)/g, function (m) {
      mdLinkStore.push(m);
      return '\uE001L' + (mdLinkStore.length - 1) + '\uE001';
    });

    // 前导不能为 \w、@ 或 /，避免 email 与 URL 中的 @ 被误判。
    // 后续不能为 \w，避免 @user123abc 被截断为 @user123。
    src = src.replace(/(^|[^\w@\/])@([a-zA-Z0-9_]{3,20})(?=[^\w]|$)/g, function (m, prefix, name) {
      const href =
        window.fw && window.fw.userLink
          ? window.fw.userLink(name)
          : '/users/' + encodeURIComponent(name);
      return prefix + '[@' + name + '](' + href + ')';
    });

    // 还原被保护的 Markdown 链接
    src = src.replace(/\uE001L(\d+)\uE001/g, function (m, idx) {
      return mdLinkStore[parseInt(idx, 10)] || '';
    });

    let html;
    try {
      html = window.marked.parse(src);
    } catch (e) {
      return esc(src);
    }

    // 将 marked 生成的 <input type="checkbox"> 替换为 Unicode 字符。
    // 不保留 input 元素：其样式跨浏览器不稳定，且依赖 DOMPurify 的
    // 标签白名单。Unicode 字符为纯文本，不受后续处理影响。
    html = html.replace(/<input[^>]*\btype\s*=\s*["']?checkbox["']?[^>]*>/gi, function (m) {
      return /\bchecked\b/i.test(m) ? '☑' : '☐';
    });

    // 还原高亮。内容转义，不解析嵌套 Markdown。
    html = html.replace(/\uE100HL(\d+)\uE100/g, function (m, idx) {
      const c = highlights[parseInt(idx, 10)] || '';
      const safe = c.replace(/[&<>"']/g, function (ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
      });
      return '<mark>' + safe + '</mark>';
    });

    try {
      return window.DOMPurify.sanitize(html, {
        ALLOWED_TAGS: MD_ALLOWED_TAGS,
        ALLOWED_ATTR: MD_ALLOWED_ATTR,
        ALLOWED_URI_REGEXP: MD_URI_REGEXP,
        // 仅允许 checkbox 这一种 input type
        ALLOWED_INPUT_TYPES: ['checkbox'],
        KEEP_CONTENT: true,
      });
    } catch (e) {
      return esc(src);
    }
  }

  window.fw.renderMarkdown = renderMarkdown;
  window.fw.renderUserContent = renderUserContent;

  // ============================================================
  // 前端小工具
  // ============================================================

  window.fw.util = {
    // 宽松去标签（正则），不解码实体
    stripHtml: function (s) {
      return String(s == null ? '' : s).replace(/<[^>]*>/g, '');
    },

    // 严格去标签（DOM 解析），解码 &amp; 等实体
    stripHtmlStrict: function (s) {
      const tmp = document.createElement('div');
      tmp.innerHTML = s || '';
      return (tmp.textContent || tmp.innerText || '').trim();
    },

    // 本地时间，格式 YYYY-MM-DD HH:MM
    formatTime: function (ts) {
      if (!ts) return '';
      const d = new Date(ts);
      const pad = function (n) {
        return String(n).padStart(2, '0');
      };
      return (
        d.getFullYear() +
        '-' +
        pad(d.getMonth() + 1) +
        '-' +
        pad(d.getDate()) +
        ' ' +
        pad(d.getHours()) +
        ':' +
        pad(d.getMinutes())
      );
    },

    /**
     * 给元素重放一次 CSS animation。
     *
     * 用法：fw.util.replayAnim(el, 'fw-shake')
     *
     * 为什么要"移除 class → 强制回流 → 重新加 class"：
     *   CSS animation 只在 class 从无到有时启动；如果元素上已经挂着同一个
     *   class（比如用户连续两次点错），直接再 classList.add 不会重新播放。
     *   读一次 offsetWidth 会强制浏览器计算布局，把动画状态清掉。
     *
     * 动画结束自动移除 class，避免 class 常驻导致后续状态切换被误触发。
     * 同时尊重 prefers-reduced-motion：开了"减少动态效果"就什么都不做。
     */
    replayAnim: function (el, cls) {
      if (!el || !cls) return;
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      el.classList.remove(cls);
      // 强制回流，让浏览器把上一轮动画状态清掉
      void el.offsetWidth;
      el.classList.add(cls);
      el.addEventListener(
        'animationend',
        function onEnd() {
          el.classList.remove(cls);
          el.removeEventListener('animationend', onEnd);
        },
        { once: true },
      );
    },

    // 复制文本。优先使用 clipboard API，失败时回退至 execCommand。
    copyText: function (text) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text);
      }
      return new Promise(function (resolve, reject) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        try {
          const ok = document.execCommand('copy');
          document.body.removeChild(ta);
          ok ? resolve() : reject(new Error('复制失败'));
        } catch (e) {
          document.body.removeChild(ta);
          reject(e);
        }
      });
    },
  };

  // ============================================================
  // API 降级工具
  // ============================================================
  //
  // 尝试请求正常 API；如果返回非 2xx 状态码或发生网络错误，
  // 则回退请求 GitHub 上的 JSON 镜像文件。
  // 如果触发了降级，会在页面顶部显示黄色提示条。

  let fallbackWarned = false;
  function showFallbackWarning() {
    if (fallbackWarned) return;
    fallbackWarned = true;
    const banner = document.createElement('div');
    banner.id = 'fwFallbackBanner';
    banner.style.cssText =
      'position:fixed;top:0;left:0;right:0;background:#d99a44;color:#000;text-align:center;padding:8px;font-size:14px;z-index:99999;box-shadow:0 2px 10px rgba(0,0,0,0.2);';
    banner.innerHTML =
      '⚠️ 数据库连接异常，当前展示的是 <strong>最近同步的镜像快照</strong>（可能有延迟）。<a href="javascript:location.reload()" style="color:#000;text-decoration:underline;margin-left:10px;">刷新重试</a>';
    document.body.appendChild(banner);

    // 给 body 加个 padding，防止遮挡导航
    document.body.style.paddingTop = '40px';
  }

  window.fw.fetchWithFallback = async function (apiUrl, mirrorUrl) {
    try {
      const r = await fetch(apiUrl, { credentials: 'same-origin' });
      if (r.ok) {
        return { ok: true, data: await r.json(), isFallback: false };
      }
    } catch (e) {
      console.warn('[Fallback] API 请求失败:', apiUrl, e);
    }

    try {
      const r = await fetch(mirrorUrl);
      if (r.ok) {
        showFallbackWarning();
        return { ok: true, data: await r.json(), isFallback: true };
      }
    } catch (e) {
      console.warn('[Fallback] 镜像请求也失败:', mirrorUrl, e);
    }
    return { ok: false, data: null, isFallback: true };
  };

  // ============================================================
  // 域名推导
  // ============================================================
  //
  // 从 window.FW_CONFIG 读取域名配置。缺配置时使用内联兜底，
  // 保证 config.js 未加载时 getDomain 仍可用。
  //
  // 优先级：
  //   本地开发环境  使用 FW_CONFIG.localHosts
  //   Pages 预览    使用 FW_CONFIG.baseDomain 拼接
  //   正式环境      从当前 hostname 剥离子站前缀后拼接

  window.fw.getDomain = function (subdomain) {
    const cfg = window.FW_CONFIG || {};
    const baseDomain = cfg.baseDomain || 'facesworld.gn0.cc';
    const h = location.hostname;

    // 1. 本地开发环境
    if (h === 'localhost' || h === '127.0.0.1' || h.startsWith('192.168.')) {
      const local = cfg.localHosts || {};
      if (subdomain && local[subdomain]) return local[subdomain];
      return local.default || 'http://localhost:8788';
    }

    // 2. Pages 预览环境
    if (h.endsWith('.pages.dev')) {
      if (subdomain) return `https://${subdomain}.${baseDomain}`;
      return `https://${baseDomain}`;
    }

    // 3. 正式环境
    let resolvedBase = h;
    const parts = h.split('.');
    if (parts.length > 2 && ['sandbox', 'download', 'admin', 'other'].indexOf(parts[0]) !== -1) {
      resolvedBase = parts.slice(1).join('.');
    }

    if (subdomain) {
      return `${location.protocol}//${subdomain}.${resolvedBase}`;
    }
    return `${location.protocol}//${resolvedBase}`;
  };
})();

// ============================================================
// 旧版弹窗（已被 fw.ui 取代）
// ============================================================
//
// 本段为早期弹窗实现，基于 #modalOverlay 元素。后续 M2_5_ui 将
// window.fw.showModal / hideModal 覆盖为 fw.ui.alert 的快捷方式，
// 本段定义的函数不再被调用，DOM 元素也不会被创建。
//
// 保留的原因：外部可能仍存在直接调用 fw.showModal 的旧代码。
// 该调用实际走的是 M2_5_ui 的版本，本段代码不参与执行。

(function M2_modal() {
  'use strict';

  let overlay = null;
  let msgEl = null;
  let btnEl = null;

  function ensure() {
    if (overlay) return;

    const modalHTML =
      '<div class="modal-overlay" id="modalOverlay">' +
      '<div class="modal-box">' +
      '<div class="modal-title">提示</div>' +
      '<div class="modal-message" id="modalMessage">此内容不存在</div>' +
      '<button class="modal-btn" id="modalBtn">确定</button>' +
      '</div>' +
      '</div>';

    if (!document.getElementById('modalOverlay')) {
      document.body.insertAdjacentHTML('beforeend', modalHTML);
    }

    overlay = document.getElementById('modalOverlay');
    msgEl = document.getElementById('modalMessage');
    btnEl = document.getElementById('modalBtn');

    overlay.classList.remove('show');
    overlay.style.display = 'none';

    btnEl.addEventListener('click', window.fw.hideModal);
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) window.fw.hideModal();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && overlay.classList.contains('show')) {
        window.fw.hideModal();
      }
    });
  }

  window.fw.showModal = function (message) {
    ensure();
    msgEl.textContent = message || '此内容不存在';
    overlay.classList.add('show');
    overlay.style.display = 'flex';
  };

  window.fw.hideModal = function () {
    if (!overlay) return;
    overlay.classList.remove('show');
    overlay.style.display = 'none';
  };
})();

// ============================================================
// Promise 化的 alert / confirm / prompt
// ============================================================
//
// 用法：
//   fw.ui.alert(msg, options)     返回 Promise<true>
//   fw.ui.confirm(msg, options)   返回 Promise<boolean>
//   fw.ui.prompt(msg, options)    返回 Promise<string|null>
//
// options 支持 title、type、okLabel、cancelLabel、placeholder、
// defaultValue、password、validate。
//
// 末尾覆盖 window.fw.showModal / hideModal，使旧代码在调用时走
// alert。

(function M2_5_ui() {
  'use strict';

  const esc = window.fw.esc;

  function formatMessage(msg) {
    if (!msg) return '';
    return esc(String(msg)).replace(/\n/g, '<br>');
  }

  function defaultTitle(type) {
    const map = {
      info: '提示',
      success: '成功',
      warn: '注意',
      error: '错误',
      danger: '警告',
    };
    return map[type] || '提示';
  }

  function createModal(config) {
    return new Promise(function (resolve) {
      const overlay = document.createElement('div');
      overlay.className = 'ui-modal' + (config.type ? ' ui-modal-' + config.type : '');

      const titleHtml = config.title
        ? '<div class="ui-modal-title">' + esc(config.title) + '</div>'
        : '';

      let inputHtml = '';
      if (config.input) {
        inputHtml =
          '<div class="ui-modal-input-wrap">' +
          '<input type="' +
          (config.password ? 'password' : 'text') +
          '" ' +
          'class="ui-modal-input" ' +
          'placeholder="' +
          esc(config.placeholder || '') +
          '" ' +
          'value="' +
          esc(config.defaultValue || '') +
          '" ' +
          'autocomplete="off">' +
          '<div class="ui-modal-error" data-role="error"></div>' +
          '</div>';
      }

      let buttonsHtml = '';
      const buttons = config.buttons || [];
      buttons.forEach(function (b, i) {
        buttonsHtml +=
          '<button type="button" class="ui-modal-btn ' +
          (b.className || '') +
          '" ' +
          'data-index="' +
          i +
          '">' +
          esc(b.label) +
          '</button>';
      });

      overlay.innerHTML =
        '<div class="ui-modal-box">' +
        titleHtml +
        '<div class="ui-modal-message">' +
        formatMessage(config.message) +
        '</div>' +
        inputHtml +
        '<div class="ui-modal-actions">' +
        buttonsHtml +
        '</div>' +
        '</div>';

      document.body.appendChild(overlay);
      requestAnimationFrame(function () {
        overlay.classList.add('show');
      });

      const inputEl = overlay.querySelector('.ui-modal-input');
      const errorEl = overlay.querySelector('[data-role="error"]');

      // 打开弹窗时不自动把光标放进输入框，也不全选里面的文字 ——
      // 用户要求弹窗打开后保持原样，由用户自己点输入框。

      let settled = false;
      function close(value) {
        if (settled) return;
        settled = true;
        overlay.classList.remove('show');
        setTimeout(function () {
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        }, 200);
        resolve(value);
      }

      overlay.querySelectorAll('.ui-modal-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const idx = parseInt(btn.getAttribute('data-index'), 10);
          const b = buttons[idx];
          let value = b.value;
          if (b.fromInput && inputEl) value = inputEl.value;

          if (b.validate) {
            const err = b.validate(value);
            if (err) {
              if (errorEl) errorEl.textContent = err;
              if (inputEl) inputEl.focus();
              return;
            }
          }
          close(value);
        });
      });

      if (inputEl) {
        inputEl.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') {
            const primary = overlay.querySelector('.ui-modal-btn.primary');
            if (primary) primary.click();
          }
        });
        inputEl.addEventListener('input', function () {
          if (errorEl) errorEl.textContent = '';
        });
      }

      if (config.dismissable !== false) {
        // 有输入框的弹窗（prompt）点空白区域不关闭 —— 避免用户输入到一半
        // 误点遮罩把内容弄丢。取消按钮和 Esc 仍可关闭。
        if (!config.input) {
          overlay.addEventListener('click', function (e) {
            if (e.target === overlay) close(config.dismissValue);
          });
        }
        const onEsc = function (e) {
          if (e.key === 'Escape' && overlay.parentNode) {
            document.removeEventListener('keydown', onEsc);
            close(config.dismissValue);
          }
        };
        document.addEventListener('keydown', onEsc);
      }
    });
  }

  window.fw.ui = {
    alert: function (message, options) {
      options = options || {};
      const type = options.type || 'info';
      return createModal({
        title: options.title || defaultTitle(type),
        message: message,
        type: type,
        buttons: [{ label: options.okLabel || '确定', value: true, className: 'primary' }],
        dismissValue: true,
      });
    },

    confirm: function (message, options) {
      options = options || {};
      const type = options.type || 'info';
      return createModal({
        title: options.title || defaultTitle(type),
        message: message,
        type: type,
        buttons: [
          { label: options.cancelLabel || '取消', value: false },
          {
            label: options.okLabel || '确定',
            value: true,
            className: 'primary' + (type === 'danger' ? ' danger' : ''),
          },
        ],
        dismissValue: false,
      });
    },

    prompt: function (message, options) {
      options = options || {};
      const type = options.type || 'info';
      return createModal({
        title: options.title || defaultTitle(type),
        message: message,
        type: type,
        input: true,
        password: !!options.password,
        placeholder: options.placeholder || '',
        defaultValue: options.defaultValue || '',
        buttons: [
          { label: options.cancelLabel || '取消', value: null },
          {
            label: options.okLabel || '确定',
            className: 'primary',
            fromInput: true,
            validate: options.validate,
          },
        ],
        dismissValue: null,
      });
    },

    /**
     * 轻提示。不打断操作，几秒后自动消失。
     *
     * 为什么需要：原来全站只有模态框（alert / confirm / prompt），
     * 每一条反馈都要用户点"确定"才能继续。"已启用插件"这种不需要
     * 确认的信息用模态框是打扰。
     *
     * options:
     *   type     info | success | warn | error
     *   ms       停留时长，默认 4000
     *   action   { label, onClick } —— 右侧一个可点的动作链接
     *
     * 为什么 action 是对象而不是直接把 HTML 塞进 message：
     * 提示文案里可能含用户可控内容（插件名、文件名），拼 HTML 会漏转义。
     * 这里文案走 textContent，只有 action.label 是开发者写的固定文案。
     */
    toast: function (message, options) {
      options = options || {};
      const type = options.type || 'info';
      const ms = typeof options.ms === 'number' ? options.ms : 4000;

      let host = document.getElementById('fwToastHost');
      if (!host) {
        host = document.createElement('div');
        host.id = 'fwToastHost';
        host.className = 'fw-toast-host';
        // aria-live：屏幕阅读器会读出提示内容
        host.setAttribute('role', 'status');
        host.setAttribute('aria-live', 'polite');
        document.body.appendChild(host);
      }

      const node = document.createElement('div');
      node.className = 'fw-toast fw-toast-' + type;

      const text = document.createElement('span');
      text.className = 'fw-toast-text';
      text.textContent = String(message == null ? '' : message);
      node.appendChild(text);

      // 动作链接（如"立即应用"）
      if (options.action && options.action.label) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'fw-toast-action';
        btn.textContent = options.action.label;
        btn.addEventListener('click', function () {
          try {
            options.action.onClick && options.action.onClick();
          } catch (e) {
            console.error('[toast] action 抛错', e);
          }
          dismiss();
        });
        node.appendChild(btn);
      }

      // 关闭按钮：长提示（含动作）给用户一个主动收起的出口
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'fw-toast-close';
      close.setAttribute('aria-label', '关闭提示');
      close.textContent = '×';
      close.addEventListener('click', dismiss);
      node.appendChild(close);

      let timer = null;
      let removed = false;

      function dismiss() {
        if (removed) return;
        removed = true;
        if (timer) clearTimeout(timer);
        node.classList.add('fw-toast-out');
        setTimeout(function () {
          node.remove();
        }, 200);
      }

      // 鼠标移入暂停自动消失 —— 用户可能正在读，或正要点击动作
      node.addEventListener('mouseenter', function () {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      });
      node.addEventListener('mouseleave', function () {
        if (!removed && !timer) timer = setTimeout(dismiss, 1200);
      });

      host.appendChild(node);
      timer = setTimeout(dismiss, ms);

      return { dismiss: dismiss, el: node };
    },
  };

  // 兼容层。旧的 fw.showModal / hideModal 统一走 fw.ui.alert。
  // 调用 hideModal 为空操作——alert 由自身按钮关闭。
  window.fw.showModal = function (message) {
    window.fw.ui.alert(message || '此内容不存在', { type: 'info' });
  };
  window.fw.hideModal = function () {};
})();

// ============================================================
// 自定义下拉组件
// ============================================================
//
// 替换原生 <select> 的外观，保留原 <select> 元素（设为隐藏），
// .value 与 change 事件保持有效。
//
// 初始化选择器：
//   select.settings-select
//   .sb-input-wrap select
//   .sort-select-wrapper select
//
// 全局暴露 fwSelect.init 与 fwSelect.initOne，供动态插入的
// <select> 手动初始化。

(function () {
  'use strict';

  function initOne(select) {
    if (select.dataset.fwSelectReady) return;
    select.dataset.fwSelectReady = '1';

    // 搜索模式：给 select 加 data-searchable 属性即可。
    // 选项很多时（如"列出所有已启用插件"）光靠滚动找太慢。
    const searchable = select.hasAttribute('data-searchable');

    const wrap = document.createElement('span');
    wrap.className = 'fw-select';

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'fw-select-trigger';

    const label = document.createElement('span');
    label.className = 'fw-select-label';

    const arrow = document.createElement('span');
    arrow.className = 'fw-select-arrow';
    arrow.innerHTML =
      '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">' +
      '<path d="M1.5 3.5L5 7L8.5 3.5" fill="none" stroke="currentColor" ' +
      'stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '</svg>';

    trigger.appendChild(label);
    trigger.appendChild(arrow);

    const menu = document.createElement('div');
    menu.className = 'fw-select-menu';
    menu.setAttribute('role', 'listbox');

    // 搜索框：只在 searchable 时创建，放在菜单顶部
    let searchInput = null;
    if (searchable) {
      searchInput = document.createElement('input');
      searchInput.type = 'text';
      searchInput.className = 'fw-select-search';
      searchInput.setAttribute('placeholder', '搜索…');
      searchInput.setAttribute('autocomplete', 'off');
      searchInput.setAttribute('spellcheck', 'false');
      // 搜索框本身不该被 aria 当成选项
      searchInput.setAttribute('aria-label', '搜索选项');
      menu.appendChild(searchInput);
    }

    const list = document.createElement('ul');
    list.className = 'fw-select-list';
    menu.appendChild(list);

    wrap.appendChild(trigger);
    wrap.appendChild(menu);
    select.parentNode.insertBefore(wrap, select);
    wrap.appendChild(select);

    select.hidden = true;

    // 当前过滤关键词
    let keyword = '';
    // 键盘高亮项索引（-1 表示未高亮）
    let cursor = -1;

    /** 当前可见的选项元素（受搜索过滤影响） */
    function visibleItems() {
      return Array.from(list.querySelectorAll('.fw-select-option')).filter(
        function (li) {
          return !li.hidden;
        },
      );
    }

    function rebuildOptions() {
      list.innerHTML = '';

      Array.from(select.options).forEach(function (opt) {
        const li = document.createElement('li');
        li.className = 'fw-select-option';
        li.setAttribute('role', 'option');
        li.dataset.value = opt.value;
        li.textContent = opt.textContent;
        if (opt.value === select.value) {
          li.classList.add('is-selected');
          li.setAttribute('aria-selected', 'true');
        }
        li.addEventListener('click', function (e) {
          e.stopPropagation();
          if (select.value !== opt.value) {
            select.value = opt.value;
            select.dispatchEvent(new Event('change', { bubbles: true }));
          }
          updateLabel();
          close();
        });
        list.appendChild(li);
      });

      applyFilter();
      updateLabel();
    }

    /**
     * 按关键词过滤。空结果给一条提示，避免"菜单里什么都没有"。
     */
    function applyFilter() {
      const kw = keyword.trim().toLowerCase();
      let shown = 0;

      list.querySelectorAll('.fw-select-option').forEach(function (li) {
        const hit = !kw || li.textContent.toLowerCase().indexOf(kw) !== -1;
        li.hidden = !hit;
        if (hit) shown++;
      });

      // 空态提示
      let empty = list.querySelector('.fw-select-empty');
      if (!shown) {
        if (!empty) {
          empty = document.createElement('li');
          empty.className = 'fw-select-empty';
          empty.textContent = '没有匹配的选项';
          list.appendChild(empty);
        }
      } else if (empty) {
        empty.remove();
      }

      cursor = -1;
      highlight(cursor);
    }

    /** 键盘高亮：给第 n 个可见项加 is-cursor */
    function highlight(n) {
      const items = visibleItems();
      items.forEach(function (li, i) {
        li.classList.toggle('is-cursor', i === n);
      });
      if (n >= 0 && items[n]) {
        items[n].scrollIntoView({ block: 'nearest' });
      }
    }

    function updateLabel() {
      const opt = select.options[select.selectedIndex];
      label.textContent = opt ? opt.textContent : '';
      list.querySelectorAll('.fw-select-option').forEach(function (li) {
        const on = li.dataset.value === select.value;
        li.classList.toggle('is-selected', on);
        if (on) li.setAttribute('aria-selected', 'true');
        else li.removeAttribute('aria-selected');
      });
    }

    function open() {
      closeAllExcept(wrap);
      wrap.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');

      // 每次打开重置搜索与高亮，避免上次的过滤残留
      if (searchInput) {
        searchInput.value = '';
        keyword = '';
        applyFilter();
        // 打开后光标直接进搜索框，用户可以立刻打关键词
        setTimeout(function () {
          searchInput.focus();
        }, 0);
      }
    }

    function close() {
      wrap.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
      cursor = -1;
      highlight(-1);
    }

    function toggle() {
      if (wrap.classList.contains('is-open')) close();
      else open();
    }

    trigger.addEventListener('click', function (e) {
      e.stopPropagation();
      toggle();
    });

    // 搜索输入
    if (searchInput) {
      searchInput.addEventListener('input', function () {
        keyword = searchInput.value;
        applyFilter();
      });

      // 搜索框里的键盘：上下选择、回车确认、Esc 关闭
      searchInput.addEventListener('keydown', function (e) {
        const items = visibleItems();

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (!items.length) return;
          cursor = Math.min(cursor + 1, items.length - 1);
          highlight(cursor);
          return;
        }

        if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (!items.length) return;
          cursor = Math.max(cursor - 1, 0);
          highlight(cursor);
          return;
        }

        if (e.key === 'Enter') {
          e.preventDefault();
          // 有高亮项就选它；没有就选第一个可见项
          const target = cursor >= 0 ? items[cursor] : items[0];
          if (target) target.click();
          return;
        }

        if (e.key === 'Escape') {
          e.preventDefault();
          close();
          trigger.focus();
        }
      });
    }

    // select 原生的 value 被程序改动时同步 UI。
    // 典型场景：update-preferences 成功后重置下拉值。
    const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    if (desc && desc.set) {
      Object.defineProperty(select, 'value', {
        get: desc.get,
        set: function (v) {
          desc.set.call(this, v);
          updateLabel();
        },
        configurable: true,
      });
    }

    // 监听 option 变更。典型场景：插件列表异步加载后填充。
    const mo = new MutationObserver(function () {
      rebuildOptions();
    });
    mo.observe(select, { childList: true });

    rebuildOptions();
  }

  function closeAllExcept(except) {
    document.querySelectorAll('.fw-select.is-open').forEach(function (el) {
      if (el === except) return;
      el.classList.remove('is-open');
      const t = el.querySelector('.fw-select-trigger');
      if (t) t.setAttribute('aria-expanded', 'false');
    });
  }

  document.addEventListener('click', function () {
    closeAllExcept();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeAllExcept();
  });

  function initAll(root) {
    const scope = root || document;
    scope
      .querySelectorAll(
        'select.settings-select, .sb-input-wrap select, .sort-select-wrapper select',
      )
      .forEach(initOne);
  }

  window.fwSelect = { init: initAll, initOne: initOne };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      initAll();
    });
  } else {
    initAll();
  }
})();

// ============================================================
// 评级卡 Web Component
// ============================================================
//
// 用法：
//   <rating-card kind="survival" level="safe" grade="0"
//                code="Region =) -0" name="示例区域">
//     <r-row pct="10">安全</r-row>
//     <r-row pct="15">稳定</r-row>
//     ...
//   </rating-card>
//
// kind 三选一：survival / creature / object。
// level 决定配色：safe / low / mid / high / extreme / unknown。
// 每一行的 pct 为进度条百分比。data-label 可覆盖默认标签。

(function () {
  'use strict';

  const SCHEMAS = {
    survival: {
      typeLabel: '生存难度',
      kindLabel: 'REGION',
      attrs: ['安全', '稳定', '宜居', '危险存在'],
    },
    creature: {
      typeLabel: '生物评级',
      kindLabel: 'ENTITY',
      attrs: ['危险度', '智力', '体型', '分布'],
    },
    object: {
      typeLabel: '物品评级',
      kindLabel: 'OBJECT',
      attrs: ['危险度', '实用性', '稀有度', '稳定性'],
    },
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function renderFaces(text) {
    return String(text || '').replace(/=(\)|\(|\||∫)/g, function (m, sym) {
      if (sym === ')') {
        return '<span class="face-icon face-smile"><span class="eq">=</span><span class="mouth">)</span></span>';
      }
      if (sym === '(') {
        return '<span class="face-icon face-smile"><span class="eq">=</span><span class="mouth">(</span></span>';
      }
      if (sym === '|') {
        return '<span class="face-icon face-smile"><span class="eq">=</span><span class="mouth">|</span></span>';
      }
      if (sym === '∫') {
        return '<span class="face-icon face-smile"><span class="eq">=</span><span class="mouth">∫</span></span>';
      }
      return m;
    });
  }

  function buildCard(host) {
    const kind = host.getAttribute('kind') || '';
    const schema = SCHEMAS[kind];
    if (!schema) return '';

    const level = host.getAttribute('level') || 'unknown';
    const grade = host.getAttribute('grade') || '?';
    const code = host.getAttribute('code') || '';
    const name = host.getAttribute('name') || '';

    // 读取所有 <r-row> 子元素。每一项支持：
    //   textContent     右侧显示值
    //   pct="10"        进度条百分比
    //   data-label="X"  覆盖左侧标签（不写时使用 schema.attrs 对应位置）
    const rowEls = host.querySelectorAll('r-row');
    const rows = [];
    for (let i = 0; i < rowEls.length; i++) {
      rows.push({
        value: (rowEls[i].textContent || '').trim(),
        pct: Number(rowEls[i].getAttribute('pct')) || 0,
        label: rowEls[i].getAttribute('data-label'),
      });
    }

    const rowsHtml = schema.attrs
      .map(function (defaultLabel, i) {
        const r = rows[i] || { value: '—', pct: 0, label: null };
        const label = r.label && r.label.trim() ? r.label.trim() : defaultLabel;
        const isLevel = i === 0 ? ' is-level' : '';
        return (
          '<div class="rating-row">' +
          '<span class="r-label">' +
          esc(label) +
          '</span>' +
          '<span class="r-bar" style="--v: ' +
          r.pct +
          '%;"></span>' +
          '<span class="r-value' +
          isLevel +
          '">' +
          esc(r.value) +
          '</span>' +
          '</div>'
        );
      })
      .join('');

    // code 允许内联表情标记（=) 等），由 renderFaces 转换
    const codeHtml = renderFaces(esc(code));

    return (
      '<div class="rating-card kind-' +
      esc(kind) +
      '" data-level="' +
      esc(level) +
      '">' +
      '<div class="rating-side">' +
      '<span class="rating-type">' +
      esc(schema.typeLabel) +
      '</span>' +
      '<div class="rating-mark"><span class="rating-class">' +
      esc(grade) +
      '</span></div>' +
      '<span class="rating-id">' +
      codeHtml +
      '</span>' +
      '</div>' +
      '<div class="rating-main">' +
      '<div class="rating-top">' +
      '<span class="rating-name">' +
      esc(name) +
      '</span>' +
      '<span class="rating-kind-label">' +
      esc(schema.kindLabel) +
      '</span>' +
      '</div>' +
      '<div class="rating-attrs">' +
      rowsHtml +
      '</div>' +
      '</div>' +
      '</div>'
    );
  }

  if (window.customElements && !window.customElements.get('rating-card')) {
    window.customElements.define(
      'rating-card',
      class extends HTMLElement {
        connectedCallback() {
          if (this._rendered) return;
          this._rendered = true;
          this.innerHTML = buildCard(this);
        }
      },
    );
  }
})();

// ============================================================
// 首屏渲染闸门
// ============================================================
//
// 设计：
//   · theme-init.js 在 <head> 里先给 <html> 加 .fw-booting；common.css 据此
//     把 body 直接子元素设为 visibility:hidden（布局、背景照常，不会白屏）。
//   · 各模块在启动时把「首屏必须等它画完的异步任务」通过 fw.bootTask(promise)
//     登记进来。登记必须发生在 boot.js 同步执行期间或内联脚本执行时。
//   · 等 document 解析完（DOMContentLoaded）、字体就绪、所有已登记任务落定
//     （成功或失败都算），再由 fw.bootReady() 移除 .fw-booting，页面一次性
//     显示，避免账号区 / 引用授权 / 工具卡片 / 列表晚到把内容顶下去。
//   · 兜底：theme-init.js 里已有 6 秒超时强制放行（脚本挂掉也不至于空白）；
//     这里在 window load 后再等一小段，若还有卡死的任务也不再等。
//
// 使用：fw.bootTask(promiseLike) 返回原 promise（方便链式调用）。
//      任务失败不会阻塞放行 —— 页面该显示错误占位或降级内容。
(function M0_bootGate() {
  'use strict';

  const fw = window.fw;
  const root = document.documentElement;
  const pending = [];
  let released = false;
  let domParsed = false;
  let fontsDone = false;

  function release() {
    if (released) return;
    released = true;
    root.classList.remove('fw-booting');
    root.classList.add('fw-ready');
    try {
      window.dispatchEvent(new CustomEvent('fw-boot-ready'));
    } catch (e) { /* ignore */ }
  }

  function maybeRelease() {
    if (released) return;
    if (!domParsed) return;
    if (pending.length === 0 && fontsDone) release();
  }

  // 字体：仅当页面确实使用（或预加载）了 webfont 时才等；超时 2.5 秒不等了，
  // 避免字体服务器慢导致整页长时间空白。
  function waitFonts() {
    if (!document.fonts || !document.fonts.ready || typeof document.fonts.ready.then !== 'function') {
      fontsDone = true;
      maybeRelease();
      return;
    }
    let settled = false;
    const done = function () {
      if (settled) return;
      settled = true;
      fontsDone = true;
      maybeRelease();
    };
    setTimeout(done, 2500);
    document.fonts.ready.then(done, done);
  }

  function onParsed() {
    if (domParsed) return;
    domParsed = true;
    // 给启动期内联脚本一个同步执行的机会（DOMContentLoaded 之后它们已执行完）。
    // 这里直接检查：若没有登记任何任务且字体已完成则放行。
    maybeRelease();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onParsed);
  } else {
    onParsed();
  }
  waitFonts();

  // 兜底一：load 之后最多再等 3 秒；超时强制放行（卡死的网络请求不该让页面
  // 一直空白）。正常任务会在此之前落定。
  window.addEventListener('load', function () {
    setTimeout(function () {
      if (!released) {
        // 不再等字体（若还没好）；剩余任务全部视为放弃等待
        fontsDone = true;
        release();
      }
    }, 3000);
  });

  // 兜底二：极端情况下 load 一直不触发（例如某个同步资源挂起），
  // DOMContentLoaded 后 8 秒强制放行。
  setTimeout(function () {
    if (!released) {
      fontsDone = true;
      release();
    }
  }, 8000);

  fw.bootTask = function (task) {
    if (!task || typeof task.then !== 'function') return task;
    let settled = false;
    const done = function () {
      if (settled) return;
      settled = true;
      const i = pending.indexOf(promise);
      if (i !== -1) pending.splice(i, 1);
      maybeRelease();
    };
    // 包一层：既不改变原 promise 的结果，也不让失败任务卡住闸门。
    const promise = Promise.resolve(task).then(
      function (v) { done(); return v; },
      function (e) { done(); throw e; },
    );
    // 防止未处理拒绝：挂一个空 catch（原始 task 的调用方仍然拿到自己的结果）。
    promise.catch(function () {});
    pending.push(promise);
    return task;
  };

  fw.bootReady = release;
  fw.isBootReady = function () { return released; };
})();