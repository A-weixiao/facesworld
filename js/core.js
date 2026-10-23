// 命名空间 + XSS 工具 + 弹窗
// 必须第一个加载 —— 其他模块都建立在 window.fw 上

(function M1_core() {
  'use strict';

  window.fw = window.fw || {};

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
    toUnwrap.forEach(function(el) {
      if (!el.parentNode) return;
      while (el.firstChild) el.parentNode.insertBefore(el.firstChild, el);
      el.parentNode.removeChild(el);
    });

    // 剥掉所有事件属性和 style / href / src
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

  function escapeAttr(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  window.fw.sanitizeHtml = sanitizeHtml;
  window.fw.esc = esc;
  window.fw.escapeAttr = esc;

  // 用户长文本渲染：转义 + 自动识别 URL / 图片 / 提及 / 加粗等
  // 责任边界：
  //   长文本（评论、简介正文）→ renderUserContent
  //   短文本 / 纯展示          → esc
  //   HTML 属性值              → escapeAttr
  //   用户自写 HTML            → 不处理（服务端白名单已过滤）
  // 任何显示用户输入的地方都必须用其中之一

  // URL 字符集：RFC 3986 允许的 ASCII + 百分号编码
  // 不含中文、不含全角标点、不含空格
  const USER_CONTENT_URL_RE =
    /(https?:\/\/[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]+|\/(?:forum-images|local--files)\/[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]+)/g;

  // 尾部标点：匹配到这些字符就剥离，还给文本
  const TRAILING_PUNCT_RE = /[.,;:!?）】》。，；：！？]$/;

  function renderUserContent(text) {
    const src = String(text == null ? '' : text);
    let out = esc(src);

    // 保护代码段 `code`
    const codeStore = [];
    out = out.replace(/`([^`\n]+)`/g, function(m, code) {
      codeStore.push(code);
      return '\uE000C' + (codeStore.length - 1) + '\uE000';
    });

    // 被拒绝的 Markdown 存这里 —— 避免后续裸 URL 二次处理
    const rawStore = [];

    // 图片 ![alt](url) —— 只允许站内图片
    out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function(m, alt, url) {
      if (!/^\/(?:local--files|forum-images)\//.test(url)) {
        rawStore.push(m);
        return '\uE000R' + (rawStore.length - 1) + '\uE000';
      }
      const urlAttr = escapeAttr(url);
      return '<a class="md-img-link" href="' + urlAttr + '">' +
        '<img src="' + urlAttr + '" alt="' + escapeAttr(alt) + '" loading="lazy" referrerpolicy="no-referrer">' +
        '</a>';
    });

    // 链接 [text](url)
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function(m, txt, url) {
      const isInternal = /^\/[a-zA-Z0-9_\-\.\/#?=&%]*$/.test(url);
      const isExternal = /^https?:\/\//i.test(url);

      const looksLikeImage = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)(\?[^\s]*)?$/i.test(url);

      if ((isExternal && looksLikeImage) || (!isInternal && !isExternal)) {
        rawStore.push(m);
        return '\uE000R' + (rawStore.length - 1) + '\uE000';
      }

      if (isExternal) {
        return '<a href="' + escapeAttr(url) + '" target="_blank" rel="noopener noreferrer">' +
          txt + '</a>';
      }
      return '<a href="' + escapeAttr(url) + '">' + txt + '</a>';
    });

    out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(^|[^*\w])\*([^*\n]+)\*(?=[^*\w]|$)/g, '$1<em>$2</em>');
    out = out.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');

    // @ 提及 —— @username（3-20 位字母数字下划线）
    // 前面不能是字母数字，避免 email 里的 @ 被误伤
    out = out.replace(/(^|[^\w@\/])@([a-zA-Z0-9_]{3,20})/g, function(m, prefix, name) {
      return prefix + '<a class="mention" href="/users/' +
        encodeURIComponent(name) + '">@' + name + '</a>';
    });

    // 恢复代码
    out = out.replace(/\uE000C(\d+)\uE000/g, function(m, idx) {
      return '<code>' + (codeStore[parseInt(idx, 10)] || '') + '</code>';
    });

    // 保护已生成的 HTML 标签
    const tagStore = [];
    out = out.replace(/<a\b[^>]*>[\s\S]*?<\/a>|<img\b[^>]*\/?>/gi, function(m) {
      tagStore.push(m);
      return '\uE000T' + (tagStore.length - 1) + '\uE000';
    });

    // 处理裸 URL
    USER_CONTENT_URL_RE.lastIndex = 0;
    out = out.replace(USER_CONTENT_URL_RE, function(url) {
      let trailing = '';
      while (url.length > 1 && TRAILING_PUNCT_RE.test(url)) {
        trailing = url.slice(-1) + trailing;
        url = url.slice(0, -1);
      }

      const isExternal = /^https?:\/\//i.test(url);
      const isInternal = /^\/(?:forum-images|local--files)\//.test(url);
      if (!isExternal && !isInternal) return esc(url) + esc(trailing);

      const urlAttr = escapeAttr(url);
      const isImg = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)(\?[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]*)?$/i.test(url);

      let html;
      if (isImg) {
        html = '<a class="md-img-link" href="' + urlAttr + '">' +
          '<img src="' + urlAttr + '" alt="" loading="lazy" referrerpolicy="no-referrer">' +
          '</a>';
      } else if (isExternal) {
        html = '<a href="' + urlAttr + '" target="_blank" rel="noopener noreferrer">' +
          esc(url) + '</a>';
      } else {
        html = '<a href="' + urlAttr + '">' + esc(url) + '</a>';
      }
      return html + esc(trailing);
    });

    // 恢复标签
    out = out.replace(/\uE000T(\d+)\uE000/g, function(m, idx) {
      return tagStore[parseInt(idx, 10)] || '';
    });

    // 恢复被拒绝的 Markdown（原样显示，不渲染）
    out = out.replace(/\uE000R(\d+)\uE000/g, function(m, idx) {
      return rawStore[parseInt(idx, 10)] || '';
    });

    return out;
  }

  // Markdown 渲染（仅评论区）
  // 依赖 vendor/marked.min.js + purify.min.js，未加载则 fallback 到纯文本
  // 安全策略：marked → DOMPurify 清洗；图片只允许站内；外链自动加 noopener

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
        mangle: false
      });
    } catch (e) {}

    // DOMPurify hook：图片 / 链接二次白名单
    try {
      window.DOMPurify.addHook('afterSanitizeAttributes', function(node) {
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
        // class 白名单过滤：只保留 MD_ALLOWED_CLASSES 里出现的类名
        // 逻辑：拆空格 → 逐项查表 → 拼回；一个都不合法就整个删掉
        if (node.nodeType === 1 && node.hasAttribute && node.hasAttribute('class')) {
          const cls = (node.getAttribute('class') || '').trim();
          const keep = cls.split(/\s+/).filter(function(c) {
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
    'p', 'br',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'strong', 'em', 'del', 'mark',
    'code', 'pre',
    'blockquote',
    'ul', 'ol', 'li',
    'a', 'img',
    'table', 'thead', 'tbody', 'tr', 'th', 'td',
    'hr',
    'input',
    'span',
    'sup', 'sub'
  ];

  const MD_ALLOWED_ATTR = [
    'href', 'src', 'alt', 'title',
    'type', 'checked', 'disabled',
    'class'
  ];

  // class 属性白名单：只保留这些类名，其余全部剥掉
  // 目前只有一个用途：消息里的"声明性小字"（如"由豆包ai生成"）
  // 新增类名前先想清楚会不会被冒充成 UI（如 role-tag / acc-btn 之类）
  const MD_ALLOWED_CLASSES = {
    'md-note': 1
  };

  // 只拦真正的危险协议（javascript: / data: / vbscript: 等）
  // 站内路径 / 相对路径 / 锚点 / mailto / tel 全部放行
  // 图片的严格白名单由 hook 单独管
  const MD_URI_REGEXP = /^(?:https?:\/\/|\/(?!\/)|#|mailto:|tel:)/i;

  function renderMarkdown(text) {
    let src = String(text == null ? '' : text);

    // 库未就绪 → fallback
    if (!setupMarkdown()) {
      return esc(src).replace(/\n/g, '<br>');
    }

    // 预处理 1：==高亮== → 占位符
    const highlights = [];
    src = src.replace(/==([^=\n]+)==/g, function(m, content) {
      highlights.push(content);
      return '\uE100HL' + (highlights.length - 1) + '\uE100';
    });

    // 预处理 2：裸站内图片路径 → Markdown 图片语法
    // 跳过已经在 ![](...) 或 [](...) 里的路径
    src = src.replace(
      /(^|[\s。，、；：！？!?])?(\/(?:local--files|forum-images)\/[^\s@<>"'）】\)\]，。；！？]+)/g,
      function(m, pre, url, offset, full) {
        // 匹配位置前两个字符是 "](" → 已在 Markdown 语法里 → 不动
        const before = full.slice(Math.max(0, offset - 2), offset);
        if (before === '](') return m;
        return (pre || '') + '![图片](' + url + ')';
      }
    );

    // 预处理 3：@提及 → Markdown 链接
    // 保护已有的 markdown 链接，避免把 [@user](url) 里的 @user 二次处理
    const mdLinkStore = [];
    src = src.replace(/\[[^\]]+\]\([^)]+\)/g, function(m) {
      mdLinkStore.push(m);
      return '\uE001L' + (mdLinkStore.length - 1) + '\uE001';
    });

    // 前面不能是 \w / @ / /，避免 email 和 URL 里的 @ 被误伤
    // 后面不能是 \w，避免 @user123abc 被截成 @user123
    src = src.replace(
      /(^|[^\w@\/])@([a-zA-Z0-9_]{3,20})(?=[^\w]|$)/g,
      function(m, prefix, name) {
        return prefix + '[@' + name + '](/users/' + encodeURIComponent(name) + ')';
      }
    );

    // 恢复被保护的 markdown 链接
    src = src.replace(/\uE001L(\d+)\uE001/g, function(m, idx) {
      return mdLinkStore[parseInt(idx, 10)] || '';
    });

    let html;
    try {
      html = window.marked.parse(src);
    } catch (e) {
      return esc(src);
    }

    // 把 marked 生成的 <input type="checkbox"> 替换成 Unicode 复选框字符。
    // 不用 <span> / <input>：前者依赖 DOMPurify 标签白名单，后者跨浏览器样式不稳。
    // Unicode 字符是纯文本，任何环节都不会被剥掉。
    html = html.replace(
      /<input[^>]*\btype\s*=\s*["']?checkbox["']?[^>]*>/gi,
      function(m) {
        return /\bchecked\b/i.test(m) ? '☑' : '☐';
      }
    );

    // 恢复高亮（内容 escape，不解析嵌套 Markdown）
    html = html.replace(/\uE100HL(\d+)\uE100/g, function(m, idx) {
      const c = highlights[parseInt(idx, 10)] || '';
      const safe = c.replace(/[&<>"']/g, function(ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
      });
      return '<mark>' + safe + '</mark>';
    });

    try {
      return window.DOMPurify.sanitize(html, {
        ALLOWED_TAGS: MD_ALLOWED_TAGS,
        ALLOWED_ATTR: MD_ALLOWED_ATTR,
        ALLOWED_URI_REGEXP: MD_URI_REGEXP,
        // 只允许 checkbox 这一种 input type
        ALLOWED_INPUT_TYPES: ['checkbox'],
        KEEP_CONTENT: true
      });
    } catch (e) {
      return esc(src);
    }
  }

  window.fw.renderMarkdown = renderMarkdown;
  window.fw.renderUserContent = renderUserContent;

  // 前端小工具：全站共用
  window.fw.util = {
    // 宽松去标签（正则），不解码实体
    stripHtml: function(s) {
      return String(s == null ? '' : s).replace(/<[^>]*>/g, '');
    },

    // 严格去标签（DOM 解析），会解码 &amp; 等实体
    stripHtmlStrict: function(s) {
      const tmp = document.createElement('div');
      tmp.innerHTML = s || '';
      return (tmp.textContent || tmp.innerText || '').trim();
    },

    // 本地时间 YYYY-MM-DD HH:MM
    formatTime: function(ts) {
      if (!ts) return '';
      const d = new Date(ts);
      const pad = function(n) { return String(n).padStart(2, '0'); };
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
             ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    },

    // 复制文本：clipboard API 优先，fallback execCommand
    copyText: function(text) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text);
      }
      return new Promise(function(resolve, reject) {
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
    }
  };

// 放在 js/core.js 的 M1_core 里
window.fw.getDomain = function(subdomain) {
  const h = location.hostname;
  
  // 1. 本地开发环境
  if (h === 'localhost' || h === '127.0.0.1' || h.startsWith('192.168.')) {
    // 返回本地端口映射（你可以根据实际情况调整）
    if (subdomain === 'sandbox') return 'http://localhost:8788';
    if (subdomain === 'download') return 'http://localhost:8789';
    return 'http://localhost:8788';
  }

  // 2. Cloudflare Pages 预览环境 —— 预览部署 URL 形态不稳定
  // （<hash>.<project>.pages.dev / <project>.pages.dev 混杂），
  // 无法可靠推导子站地址，一律打回正式主域名。
  if (h.endsWith('.pages.dev')) {
    const MAIN_HOST = 'facesworld.gn0.cc';
    if (subdomain) return `https://${subdomain}.${MAIN_HOST}`;
    return `https://${MAIN_HOST}`;
  }

  // 3. 正式环境推导
  // 假设当前域名是 sandbox.facesworld.com 或 download.facesworld.com 或 facesworld.com
  let baseDomain = h;
  
  // 如果当前包含子域名，剥离掉子域名
  const parts = h.split('.');
  if (parts.length > 2 && ['sandbox', 'download'].includes(parts[0])) {
    baseDomain = parts.slice(1).join('.'); // 剩下 facesworld.com
  }

  // 拼接
  if (subdomain) {
    return `${location.protocol}//${subdomain}.${baseDomain}`;
  }
  return `${location.protocol}//${baseDomain}`;
};
})();


// 弹窗（fw.showModal / fw.hideModal）
(function M2_modal() {
  'use strict';

  let overlay = null;
  let msgEl   = null;
  let btnEl   = null;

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
    msgEl   = document.getElementById('modalMessage');
    btnEl   = document.getElementById('modalBtn');

    overlay.classList.remove('show');
    overlay.style.display = 'none';

    btnEl.addEventListener('click', window.fw.hideModal);
    overlay.addEventListener('click', function(e) {
      if (e.target === overlay) window.fw.hideModal();
    });
    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape' && overlay.classList.contains('show')) {
        window.fw.hideModal();
      }
    });
  }

  window.fw.showModal = function(message) {
    ensure();
    msgEl.textContent = message || '此内容不存在';
    overlay.classList.add('show');
    overlay.style.display = 'flex';
  };

  window.fw.hideModal = function() {
    if (!overlay) return;
    overlay.classList.remove('show');
    overlay.style.display = 'none';
  };
})();


// Promise 化的 alert / confirm / prompt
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
      danger: '警告'
    };
    return map[type] || '提示';
  }

  function createModal(config) {
    return new Promise(function(resolve) {
      const overlay = document.createElement('div');
      overlay.className = 'ui-modal' + (config.type ? ' ui-modal-' + config.type : '');

      const titleHtml = config.title
        ? '<div class="ui-modal-title">' + esc(config.title) + '</div>'
        : '';

      let inputHtml = '';
      if (config.input) {
        inputHtml =
          '<div class="ui-modal-input-wrap">' +
            '<input type="' + (config.password ? 'password' : 'text') + '" ' +
              'class="ui-modal-input" ' +
              'placeholder="' + esc(config.placeholder || '') + '" ' +
              'value="' + esc(config.defaultValue || '') + '" ' +
              'autocomplete="off">' +
            '<div class="ui-modal-error" data-role="error"></div>' +
          '</div>';
      }

      let buttonsHtml = '';
      const buttons = config.buttons || [];
      buttons.forEach(function(b, i) {
        buttonsHtml +=
          '<button type="button" class="ui-modal-btn ' + (b.className || '') + '" ' +
            'data-index="' + i + '">' + esc(b.label) + '</button>';
      });

      overlay.innerHTML =
        '<div class="ui-modal-box">' +
          titleHtml +
          '<div class="ui-modal-message">' + formatMessage(config.message) + '</div>' +
          inputHtml +
          '<div class="ui-modal-actions">' + buttonsHtml + '</div>' +
        '</div>';

      document.body.appendChild(overlay);
      requestAnimationFrame(function() { overlay.classList.add('show'); });

      const inputEl = overlay.querySelector('.ui-modal-input');
      const errorEl = overlay.querySelector('[data-role="error"]');

      if (inputEl) {
        setTimeout(function() { inputEl.focus(); inputEl.select(); }, 60);
      }

      let settled = false;
      function close(value) {
        if (settled) return;
        settled = true;
        overlay.classList.remove('show');
        setTimeout(function() {
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        }, 200);
        resolve(value);
      }

      overlay.querySelectorAll('.ui-modal-btn').forEach(function(btn) {
        btn.addEventListener('click', function() {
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
        inputEl.addEventListener('keydown', function(e) {
          if (e.key === 'Enter') {
            const primary = overlay.querySelector('.ui-modal-btn.primary');
            if (primary) primary.click();
          }
        });
        inputEl.addEventListener('input', function() {
          if (errorEl) errorEl.textContent = '';
        });
      }

      if (config.dismissable !== false) {
        overlay.addEventListener('click', function(e) {
          if (e.target === overlay) close(config.dismissValue);
        });
        const onEsc = function(e) {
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
    alert: function(message, options) {
      options = options || {};
      const type = options.type || 'info';
      return createModal({
        title: options.title || defaultTitle(type),
        message: message,
        type: type,
        buttons: [
          { label: options.okLabel || '确定', value: true, className: 'primary' }
        ],
        dismissValue: true
      });
    },

    confirm: function(message, options) {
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
            className: 'primary' + (type === 'danger' ? ' danger' : '')
          }
        ],
        dismissValue: false
      });
    },

    prompt: function(message, options) {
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
            validate: options.validate
          }
        ],
        dismissValue: null
      });
    }
  };
  // 兼容层：老的 fw.showModal / fw.hideModal 统一走 fw.ui.alert
  window.fw.showModal = function(message) {
    window.fw.ui.alert(message || '此内容不存在', { type: 'info' });
  };
  window.fw.hideModal = function() {};
})();

// 自定义下拉组件：替换原生 <select> 的外观
// 保留原 <select>（隐藏），.value 和 change 事件仍有效
(function () {
  'use strict';

  function initOne(select) {
    if (select.dataset.fwSelectReady) return;
    select.dataset.fwSelectReady = '1';

    // 创建 wrapper 和 UI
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

    const menu = document.createElement('ul');
    menu.className = 'fw-select-menu';
    menu.setAttribute('role', 'listbox');

    wrap.appendChild(trigger);
    wrap.appendChild(menu);
    select.parentNode.insertBefore(wrap, select);
    wrap.appendChild(select);

    select.hidden = true;

    function rebuildOptions() {
      menu.innerHTML = '';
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
        menu.appendChild(li);
      });
      updateLabel();
    }

    function updateLabel() {
      const opt = select.options[select.selectedIndex];
      label.textContent = opt ? opt.textContent : '';
      const lis = menu.querySelectorAll('.fw-select-option');
      lis.forEach(function (li) {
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
    }

    function close() {
      wrap.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
    }

    function toggle() {
      if (wrap.classList.contains('is-open')) close();
      else open();
    }

    trigger.addEventListener('click', function (e) {
      e.stopPropagation();
      toggle();
    });

    // select 原生的 value 被程序改动时同步 UI
    // （比如 update-preferences 成功后重置）
    const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    if (desc && desc.set) {
      Object.defineProperty(select, 'value', {
        get: desc.get,
        set: function (v) {
          desc.set.call(this, v);
          updateLabel();
        },
        configurable: true
      });
    }

    // 监听 option 变更（沙盒站动态加板式列表时用到）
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

  document.addEventListener('click', function () { closeAllExcept(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeAllExcept();
  });

  function initAll(root) {
    const scope = root || document;
    scope.querySelectorAll(
      'select.settings-select, .sb-input-wrap select, .sort-select-wrapper select'
    ).forEach(initOne);
  }

  window.fwSelect = { init: initAll, initOne: initOne };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { initAll(); });
  } else {
    initAll();
  }
})();

// 评级卡 Web Component
(function() {
  'use strict';

  const SCHEMAS = {
    survival: {
      typeLabel: '生存难度',
      kindLabel: 'REGION',
      attrs: ['安全', '稳定', '宜居', '危险存在']
    },
    creature: {
      typeLabel: '生物评级',
      kindLabel: 'ENTITY',
      attrs: ['危险度', '智力', '体型', '分布']
    },
    object: {
      typeLabel: '物品评级',
      kindLabel: 'OBJECT',
      attrs: ['危险度', '实用性', '稀有度', '稳定性']
    }
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function renderFaces(text) {
    return String(text || '').replace(/=(\)|\(|\||∫)/g, function(m, sym) {
      if (sym === ')') {
        return '<span class="inline-smile"><span class="eq">=</span><span class="paren">)</span></span>';
      }
      if (sym === '(') {
        return '<span class="inline-cry"><span class="eq">=</span><span class="paren">(</span></span>';
      }
      if (sym === '|') {
        return '<span class="inline-flat"><span class="eq">=</span><span class="pipe">|</span></span>';
      }
      if (sym === '∫') {
        return '<span class="inline-joycry"><span class="eq">=</span><span class="mouth-char">∫</span></span>';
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
    const code  = host.getAttribute('code') || '';
    const name  = host.getAttribute('name') || '';

    // 读取所有 <r-row> 子元素
    // 每一项支持：
    //   textContent     → 右侧显示值
    //   pct="10"        → 进度条百分比
    //   data-label="X"  → 覆盖左侧标签（不写则用 schema.attrs 里对应位置的默认值）
    const rowEls = host.querySelectorAll('r-row');
    const rows = [];
    for (let i = 0; i < rowEls.length; i++) {
      rows.push({
        value: (rowEls[i].textContent || '').trim(),
        pct: Number(rowEls[i].getAttribute('pct')) || 0,
        label: rowEls[i].getAttribute('data-label')
      });
    }

    // 属性行 HTML
    const rowsHtml = schema.attrs.map(function(defaultLabel, i) {
      const r = rows[i] || { value: '—', pct: 0, label: null };
      // data-label 优先，否则用 schema 的默认标签
      const label = (r.label && r.label.trim()) ? r.label.trim() : defaultLabel;
      // 第一行自动高亮
      const isLevel = i === 0 ? ' is-level' : '';
      return '<div class="rating-row">' +
        '<span class="r-label">' + esc(label) + '</span>' +
        '<span class="r-bar" style="--v: ' + r.pct + '%;"></span>' +
        '<span class="r-value' + isLevel + '">' + esc(r.value) + '</span>' +
      '</div>';
    }).join('');

    // code 允许表情 HTML（用 renderFaces 转换 =) 等标记）
    const codeHtml = renderFaces(esc(code));

    return '<div class="rating-card kind-' + esc(kind) + '" data-level="' + esc(level) + '">' +
      '<div class="rating-side">' +
        '<span class="rating-type">' + esc(schema.typeLabel) + '</span>' +
        '<div class="rating-mark"><span class="rating-class">' + esc(grade) + '</span></div>' +
        '<span class="rating-id">' + codeHtml + '</span>' +
      '</div>' +
      '<div class="rating-main">' +
        '<div class="rating-top">' +
          '<span class="rating-name">' + esc(name) + '</span>' +
          '<span class="rating-kind-label">' + esc(schema.kindLabel) + '</span>' +
        '</div>' +
        '<div class="rating-attrs">' + rowsHtml + '</div>' +
      '</div>' +
    '</div>';
  }

  // 注册自定义元素
  if (window.customElements && !window.customElements.get('rating-card')) {
    window.customElements.define('rating-card', class extends HTMLElement {
      connectedCallback() {
        if (this._rendered) return;
        this._rendered = true;
        this.innerHTML = buildCard(this);
      }
    });
  }
})();