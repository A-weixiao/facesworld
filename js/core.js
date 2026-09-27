/* ==============================================================
   core.js — 命名空间 + XSS 工具 + 弹窗 + fw.ui

   ⚠️ 提供：
     · window.fw.sanitizeHtml / escapeAttr / esc
     · window.fw.showModal / hideModal
     · window.fw.ui.alert / confirm / prompt

   ⚠️ 依赖：无。
   本文件必须第一个加载——所有其他模块都建立在 window.fw 之上。
   ============================================================== */
/* ==============================================================
   M1: 命名空间 + XSS 工具
   ============================================================== */
(function M1_core() {
  'use strict';

  window.fw = window.fw || {};

  function sanitizeHtml(html) {
    var parser = new DOMParser();
    var doc = parser.parseFromString('<div>' + html + '</div>', 'text/html');
    var root = doc.body.firstChild;
    if (!root) return '';

    var allowed = { SPAN: 1, B: 1, I: 1, EM: 1, STRONG: 1, DEL: 1 };

    var all = root.querySelectorAll('*');
    var toUnwrap = [];
    for (var i = 0; i < all.length; i++) {
      if (!allowed[all[i].tagName]) toUnwrap.push(all[i]);
    }
    toUnwrap.forEach(function(el) {
      if (!el.parentNode) return;
      while (el.firstChild) el.parentNode.insertBefore(el.firstChild, el);
      el.parentNode.removeChild(el);
    });

    var kept = root.querySelectorAll('*');
    for (var j = 0; j < kept.length; j++) {
      var el = kept[j];
      var attrs = el.attributes;
      for (var k = attrs.length - 1; k >= 0; k--) {
        var name = attrs[k].name.toLowerCase();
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
      return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c];
    });
  }

  window.fw.sanitizeHtml = sanitizeHtml;
  window.fw.escapeAttr = escapeAttr;
  window.fw.esc = esc;

  // ============================================================
  // 用户长文本渲染：转义 + 自动识别 URL（链接 / 图片）
  //
  //   责任边界（改代码前先看这里）：
  //     · 长文本（评论、简介正文）→ fw.renderUserContent(text)
  //     · 短文本 / 纯展示      → fw.esc(text)
  //     · HTML 属性值          → fw.escapeAttr(value)
  //     · 用户自写 HTML        → 不处理（由服务端白名单过滤）
  //
  //   不要再在页面里手写转义——任何"要显示用户输入"的地方
  //   都必须调用这三个函数之一。
  // ============================================================

  // URL 字符集：RFC 3986 允许的 ASCII + 百分号编码
  // 不含中文、不含全角标点、不含空格
  var USER_CONTENT_URL_RE =
    /(https?:\/\/[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]+|\/(?:forum-images|local--files)\/[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]+)/g;

  // 尾部标点：匹配到这些字符就剥离，还给文本
  var TRAILING_PUNCT_RE = /[.,;:!?）】》。，；：！？]$/;

  function renderUserContent(text) {
    var src = String(text == null ? '' : text);
    var out = esc(src);

    // 1) 保护代码段 `code`
    var codeStore = [];
    out = out.replace(/`([^`\n]+)`/g, function (m, code) {
      codeStore.push(code);
      return '\uE000C' + (codeStore.length - 1) + '\uE000';
    });

    //  被拒绝的 Markdown 放这里 —— 避免后续裸 URL 二次处理
    var rawStore = [];

    // 2) 图片 ![alt](url) —— 只允许站内图片
      out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, alt, url) {
      if (!/^\/(?:local--files|forum-images)\//.test(url)) {
        rawStore.push(m);
        return '\uE000R' + (rawStore.length - 1) + '\uE000';
      }
      var urlAttr = escapeAttr(url);
      return '<a class="md-img-link" href="' + urlAttr + '">' +
        '<img src="' + urlAttr + '" alt="' + escapeAttr(alt) + '" loading="lazy" referrerpolicy="no-referrer">' +
        '</a>';
    });

    // 3) 链接 [text](url)
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, txt, url) {
      var isInternal = /^\/[a-zA-Z0-9_\-\.\/#?=&%]*$/.test(url);
      var isExternal = /^https?:\/\//i.test(url);

      var looksLikeImage = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)(\?[^\s]*)?$/i.test(url);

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

    // 4) 加粗
    out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');

    // 5) 斜体
    out = out.replace(/(^|[^*\w])\*([^*\n]+)\*(?=[^*\w]|$)/g, '$1<em>$2</em>');

    // 6) 删除线
    out = out.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');

    // 6.5) @ 提及 —— @username（3-20 位字母数字下划线）
    //      前面不能是字母数字（避免 email 里的 @ 被误伤）
    out = out.replace(/(^|[^\w@\/])@([a-zA-Z0-9_]{3,20})/g, function (m, prefix, name) {
      return prefix + '<a class="mention" href="/users/' +
        encodeURIComponent(name) + '">@' + name + '</a>';
    });

    // 7) 恢复代码
    out = out.replace(/\uE000C(\d+)\uE000/g, function (m, idx) {
      return '<code>' + (codeStore[parseInt(idx, 10)] || '') + '</code>';
    });

    // 8) 保护已生成的 HTML 标签
    var tagStore = [];
    out = out.replace(/<a\b[^>]*>[\s\S]*?<\/a>|<img\b[^>]*\/?>/gi, function (m) {
      tagStore.push(m);
      return '\uE000T' + (tagStore.length - 1) + '\uE000';
    });

    // 9) 处理裸 URL
    USER_CONTENT_URL_RE.lastIndex = 0;
    out = out.replace(USER_CONTENT_URL_RE, function (url) {
      var trailing = '';
      while (url.length > 1 && TRAILING_PUNCT_RE.test(url)) {
        trailing = url.slice(-1) + trailing;
        url = url.slice(0, -1);
      }

      var isExternal = /^https?:\/\//i.test(url);
      var isInternal = /^\/(?:forum-images|local--files)\//.test(url);
      if (!isExternal && !isInternal) return esc(url) + esc(trailing);

      var urlAttr = escapeAttr(url);
      var isImg = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)(\?[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]*)?$/i.test(url);

      var html;
      if (isImg) {
        //  图片：站内直接渲染，无 target；站外仍然渲染但不带 ↗（用 class 排除）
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

    // 10) 恢复标签
    out = out.replace(/\uE000T(\d+)\uE000/g, function (m, idx) {
      return tagStore[parseInt(idx, 10)] || '';
    });

    // 11) 恢复被拒绝的 Markdown（原样显示，不渲染）
    out = out.replace(/\uE000R(\d+)\uE000/g, function (m, idx) {
      return rawStore[parseInt(idx, 10)] || '';
    });

    return out;
  }

  // ============================================================
  //  Markdown 渲染（仅评论区使用）
  //    依赖 /js/vendor/marked.min.js + purify.min.js
  //    未加载 → fallback 到纯文本转义 + 换行
  //
  //  安全策略：
  //    · marked 输出 → DOMPurify 清洗
  //    · 标签 / 属性 严格白名单
  //    · 图片只允许站内 /local--files/ /forum-images/
  //    · 外链自动加 target="_blank" + rel="noopener noreferrer"
  // ============================================================

  var MARKDOWN_READY = false;

  function setupMarkdown() {
    if (MARKDOWN_READY) return true;
    if (typeof window.marked === 'undefined') return false;
    if (typeof window.DOMPurify === 'undefined') return false;

    //  marked 配置
    try {
      window.marked.setOptions({
        breaks: true,
        gfm: true,
        headerIds: false,
        mangle: false
      });
    } catch (e) {}

    //  DOMPurify hook：图片 / 链接二次白名单
    try {
      window.DOMPurify.addHook('afterSanitizeAttributes', function (node) {
        if (node.tagName === 'IMG') {
          var src = node.getAttribute('src') || '';
          if (!/^\/(?:local--files|forum-images)\//.test(src)) {
            if (node.parentNode) node.parentNode.removeChild(node);
          } else {
            node.setAttribute('loading', 'lazy');
            node.setAttribute('referrerpolicy', 'no-referrer');
          }
        }
        if (node.tagName === 'A') {
          var href = node.getAttribute('href') || '';
          if (/^https?:\/\//i.test(href)) {
            node.setAttribute('target', '_blank');
            node.setAttribute('rel', 'noopener noreferrer');
          }
        }
      });
    } catch (e) {}

    MARKDOWN_READY = true;
    return true;
  }

  var MD_ALLOWED_TAGS = [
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
    'sup', 'sub'
  ];

  var MD_ALLOWED_ATTR = [
    'href', 'src', 'alt', 'title',
    'type', 'checked', 'disabled'
  ];

  //  只拦真正的危险协议（javascript: / data: / vbscript: 等）
  //  站内路径 / 相对路径 / 锚点 / mailto / tel 全部放行
  //  图片的严格白名单由 hook 单独管
  var MD_URI_REGEXP = /^(?:https?:\/\/|\/(?!\/)|#|mailto:|tel:)/i;

  function renderMarkdown(text) {
    var src = String(text == null ? '' : text);

    //  库未就绪 → fallback
    if (!setupMarkdown()) {
      return esc(src).replace(/\n/g, '<br>');
    }

    // ---- 预处理 1：==高亮== → 占位符 ----
    var highlights = [];
    src = src.replace(/==([^=\n]+)==/g, function (m, content) {
      highlights.push(content);
      return '\uE100HL' + (highlights.length - 1) + '\uE100';
    });

    // ---- 预处理 2：裸站内图片路径 → Markdown 图片语法 ----
    //    跳过已经在 ![](...) 或 [](...) 里的路径
    src = src.replace(
      /(^|[\s。，、；：！？!?])?(\/(?:local--files|forum-images)\/[^\s<>"'）】\)\]，。；！？]+)/g,
      function (m, pre, url, offset, full) {
        //  匹配位置前两个字符是 "](" → 已经在 Markdown 语法里 → 不动
        var before = full.slice(Math.max(0, offset - 2), offset);
        if (before === '](') return m;
        return (pre || '') + '![图片](' + url + ')';
      }
    );

    // ---- Markdown → HTML ----
    var html;
    try {
      html = window.marked.parse(src);
    } catch (e) {
      return esc(src);
    }

    // ---- 恢复高亮（内容 escape，不解析嵌套 Markdown） ----
    html = html.replace(/\uE100HL(\d+)\uE100/g, function (m, idx) {
      var c = highlights[parseInt(idx, 10)] || '';
      var safe = c.replace(/[&<>"']/g, function (ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
      });
      return '<mark>' + safe + '</mark>';
    });

    // ---- DOMPurify 清洗 ----
    try {
      return window.DOMPurify.sanitize(html, {
        ALLOWED_TAGS: MD_ALLOWED_TAGS,
        ALLOWED_ATTR: MD_ALLOWED_ATTR,
        ALLOWED_URI_REGEXP: MD_URI_REGEXP,
        //  DOMPurify 的 URI 白名单检查会误伤 <input type="checkbox">：
        //  "checkbox" 不像 URI，导致 type 属性被剥离 → input 退化为文本框。
        //  把 type 加入 URI_SAFE_ATTR 让它跳过这项检查。
        ADD_URI_SAFE_ATTR: ['type', 'checked', 'disabled'],
        KEEP_CONTENT: true
      });
    } catch (e) {
      return esc(src);
    }
  }

  window.fw.renderMarkdown = renderMarkdown;
  window.fw.renderUserContent = renderUserContent;
})();


/* ==============================================================
   M2: 弹窗
   ============================================================== */
(function M2_modal() {
  'use strict';

  var overlay = null;
  var msgEl   = null;
  var btnEl   = null;

  function ensure() {
    if (overlay) return;

    var modalHTML =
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

/* ==============================================================
   M2.5: UI 弹窗（Promise 化的 alert / confirm / prompt）
   ============================================================== */
(function M2_5_ui() {
  'use strict';

  var esc = window.fw.esc;

  function formatMessage(msg) {
    if (!msg) return '';
    return esc(String(msg)).replace(/\n/g, '<br>');
  }

  function defaultTitle(type) {
    var map = {
      info: '提示',
      success: '成功',
      warn: '注意',
      error: '错误',
      danger: '警告'
    };
    return map[type] || '提示';
  }

  function createModal(config) {
    return new Promise(function (resolve) {
      var overlay = document.createElement('div');
      overlay.className = 'ui-modal' + (config.type ? ' ui-modal-' + config.type : '');

      var titleHtml = config.title
        ? '<div class="ui-modal-title">' + esc(config.title) + '</div>'
        : '';

      var inputHtml = '';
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

      var buttonsHtml = '';
      var buttons = config.buttons || [];
      buttons.forEach(function (b, i) {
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
      requestAnimationFrame(function () { overlay.classList.add('show'); });

      var inputEl = overlay.querySelector('.ui-modal-input');
      var errorEl = overlay.querySelector('[data-role="error"]');

      if (inputEl) {
        setTimeout(function () { inputEl.focus(); inputEl.select(); }, 60);
      }

      var settled = false;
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
          var idx = parseInt(btn.getAttribute('data-index'), 10);
          var b = buttons[idx];
          var value = b.value;
          if (b.fromInput && inputEl) value = inputEl.value;

          if (b.validate) {
            var err = b.validate(value);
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
            var primary = overlay.querySelector('.ui-modal-btn.primary');
            if (primary) primary.click();
          }
        });
        // 用户输入时清除错误
        inputEl.addEventListener('input', function () {
          if (errorEl) errorEl.textContent = '';
        });
      }

      if (config.dismissable !== false) {
        overlay.addEventListener('click', function (e) {
          if (e.target === overlay) close(config.dismissValue);
        });
        var onEsc = function (e) {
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
      var type = options.type || 'info';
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

    confirm: function (message, options) {
      options = options || {};
      var type = options.type || 'info';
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

    prompt: function (message, options) {
      options = options || {};
      var type = options.type || 'info';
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
})();