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