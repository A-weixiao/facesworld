/* ==============================================================
   common.js — Face's World 维基公共脚本

   ⚠️ 以下 10 个 IIFE 按顺序执行，每个都假设 M1 已初始化。
      M1 提供 window.fw.esc / escapeAttr / sanitizeHtml / isNarrowViewport
      M8 必须在 M9 之前（M9 依赖 M8 挂的 rolesReady / displayName / renderAvatar）
      顺序不能改。要加新模块请追加到文件末尾。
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

/* ==============================================================
   M3: 布局注入（header + sidebar + footer）
   ============================================================== */
(function M3_layout() {
  'use strict';

  // ----- Header -----
  var headerEl = document.querySelector('.site-header');
  var isCustomHeader = headerEl && headerEl.hasAttribute('data-custom-header');
  if (headerEl && !isCustomHeader) {
    headerEl.innerHTML = `
      <div class="header-center">
        <h1><a href="/start.html">Face's World</a></h1>
        <div class="subtitle">与脸共度余生</div>
      </div>
      <div class="theme-toggle-wrapper">
        <div class="theme-switch" id="themeSwitch">
          <div class="option" data-theme="light" id="themeSun">☀</div>
          <div class="option" data-theme="dark" id="themeMoon">☽</div>
        </div>
      </div>
    `;
  }

  // ----- 侧栏 -----
  var sidebarHTML = `
    <div class="sidebar-section">
      <div class="section-title">站点导航</div>
      <ul>
        <li><a href="/start.html">主页</a></li>
        <li><a href="/sandbox.html">沙盒站</a></li>
      </ul>
    </div>
    <div class="sidebar-section">
      <div class="section-title">页面</div>
      <ul>
        <li><a href="/regions.html">区域</a></li>
        <li><a href="/random-region.html">随机区域</a></li>
        <li><a href="/entities.html">生物</a></li>
        <li><a href="/random-entity.html">随机生物</a></li>
        <li><a href="/objects.html">物品</a></li>
        <li><a href="/random-object.html">随机物品</a></li>
        <li><a href="/events.html">事件</a></li>
        <li><a href="/random-event.html">随机事件</a></li>
        <li><a href="/old-hub.html">旧页面</a></li>
        <li><a href="/trimmed-hub.html">保留页</a></li>
      </ul>
    </div>
    <div class="sidebar-section">
      <div class="section-title">功能与管理</div>
      <ul>
        <li><a href="/search.html">页面搜索</a></li>
        <li><a href="/themes.html">原创板式</a></li>
      </ul>
    </div>
  `;
  var sidebarEl = document.getElementById('leftSidebar');
  if (sidebarEl && !sidebarEl.innerHTML.trim()) {
    sidebarEl.innerHTML = sidebarHTML;
  }

  // ----- 页脚 -----
  var footerEl = document.querySelector('.site-footer');
  if (footerEl && !footerEl.innerHTML.trim()) {
    footerEl.innerHTML = `
      <div class="footer-notice">
        <p>如本页无特殊声明，未经著作权人书面许可，任何单位或个人不得以任何方式使用本作品。</p>
      </div>
      <div class="footer-links">
        <a href="/terms.html">用户服务协议</a>
        <span class="footer-sep">·</span>
        <a href="/privacy.html">隐私政策</a>
      </div>
      <div>© Face's World维基</div>
    `;
  }
})();


/* ==============================================================
   M4: 主题切换
   ============================================================== */
(function M4_theme() {
  'use strict';

  var html = document.documentElement;
  var currentTheme = html.getAttribute('data-theme');
  var isSpecialTheme = currentTheme && currentTheme !== 'dark' && currentTheme !== 'light';
  if (isSpecialTheme) return;

  var themeTransitionTimer = null;

  function updateThemeSwitchUI() {
    var current = html.getAttribute('data-theme');
    var opts = document.querySelectorAll('.theme-switch .option');
    for (var i = 0; i < opts.length; i++) {
      opts[i].classList.toggle('active', opts[i].getAttribute('data-theme') === current);
    }
  }

  document.addEventListener('click', function(e) {
    var opt = e.target.closest && e.target.closest('.theme-switch .option');
    if (!opt) return;
    var theme = opt.getAttribute('data-theme');
    if (theme !== 'light' && theme !== 'dark') return;
    e.preventDefault();

    if (html.getAttribute('data-theme') === theme) return;

    html.classList.add('theme-transitioning');
    html.setAttribute('data-theme', theme);
    try { localStorage.setItem('theme', theme); } catch (err) {}
    updateThemeSwitchUI();

    clearTimeout(themeTransitionTimer);
    themeTransitionTimer = setTimeout(function() {
      html.classList.remove('theme-transitioning');
    }, 400);
  });

  setTimeout(updateThemeSwitchUI, 0);
})();


/* ==============================================================
   M5: 侧栏折叠
   ============================================================== */
(function M5_sidebar() {
  'use strict';

  var html = document.documentElement;
  var sidebarEl = document.getElementById('leftSidebar');
  var sidebarToggle = document.getElementById('sidebarToggle');

  if (sidebarToggle) {
    sidebarToggle.addEventListener('click', function(e) {
      e.preventDefault();
      var isCollapsed = html.classList.toggle('sidebar-collapsed');
      try { localStorage.setItem('sidebarCollapsed', isCollapsed ? 'true' : 'false'); } catch (err) {}
    });
  }

  document.addEventListener('click', function(e) {
    var isNarrow = window.fw.isNarrowViewport ? window.fw.isNarrowViewport() : false;
    if (isNarrow && sidebarEl && sidebarToggle) {
      var isCollapsed = html.classList.contains('sidebar-collapsed');
      if (!isCollapsed) {
        var target = e.target;
        if (!sidebarEl.contains(target) && target !== sidebarToggle && !sidebarToggle.contains(target)) {
          html.classList.add('sidebar-collapsed');
        }
      }
    }
  });

  var resizeTimer;
  var wasNarrow = window.fw.isNarrowViewport ? window.fw.isNarrowViewport() : false;

  window.addEventListener('resize', function() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function() {
      var isNarrow = window.fw.isNarrowViewport ? window.fw.isNarrowViewport() : false;

      if (isNarrow === wasNarrow) return;
      wasNarrow = isNarrow;

      if (isNarrow) {
        html.classList.add('sidebar-collapsed');
      } else {
        var sc = null;
        try { sc = localStorage.getItem('sidebarCollapsed'); } catch (err) {}
        if (sc === 'false') {
          html.classList.remove('sidebar-collapsed');
        } else {
          html.classList.add('sidebar-collapsed');
        }
      }
    }, 200);
  });
})();


/* ==============================================================
   M6: 内容组件（标签页 + 折叠块）
   标签页：Backrooms Wiki 风格 —— 纯 class 切换，不碰 URL
   ============================================================== */
(function M6_content() {
  'use strict';

  // ----- 标签页 -----
  var tabGroups = document.querySelectorAll('.wiki-tabs');
  if (tabGroups.length) {
    tabGroups.forEach(function(group) {
      var links = group.querySelectorAll('.wiki-tabs-nav a');
      var panes = group.querySelectorAll('.wiki-tab-pane');

      if (!links.length) return;

      links.forEach(function(link) {
        link.addEventListener('click', function(e) {
          e.preventDefault();
          var targetKey = this.getAttribute('data-tab');
          if (!targetKey) return;

          // 切换导航高亮
          group.querySelectorAll('.wiki-tabs-nav li').forEach(function(li) {
            li.classList.remove('active');
          });
          this.parentNode.classList.add('active');

          // 切换内容区
          panes.forEach(function(pane) {
            if (pane.getAttribute('data-tab') === targetKey) {
              pane.classList.add('active');
            } else {
              pane.classList.remove('active');
            }
          });
        });
      });
    });
  }

  // ----- 折叠块 -----
  var blocks = document.querySelectorAll('.collapsible-block');
  if (blocks.length) {
    blocks.forEach(function(block) {
      var foldedLink   = block.querySelector('.collapsible-block-folded a');
      var unfoldedLink = block.querySelector('.collapsible-block-unfolded-link a');
      var foldedDiv    = block.querySelector('.collapsible-block-folded');
      var unfoldedDiv  = block.querySelector('.collapsible-block-unfolded');

      if (foldedLink && unfoldedDiv && foldedDiv) {
        foldedLink.addEventListener('click', function(e) {
          e.preventDefault();
          foldedDiv.style.display = 'none';
          unfoldedDiv.style.display = 'block';
        });
      }
      if (unfoldedLink && foldedDiv && unfoldedDiv) {
        unfoldedLink.addEventListener('click', function(e) {
          e.preventDefault();
          unfoldedDiv.style.display = 'none';
          foldedDiv.style.display = 'block';
        });
      }
    });
  }
})();

/* ==============================================================
   M7: 随机跳转工具
   fw.randomRedirect(tag, statusEl)
     - tag      ：必须是页面 tags 里包含的标签，如 '区域'
     - statusEl ：状态提示元素（DOM 元素或 id 字符串）
   逻辑：拉 pages.json → 过滤含 tag 且不含管理/功能/总览 → 随机跳转
   ============================================================== */
(function M6_5_random() {
  'use strict';

  window.fw.randomRedirect = function(requiredTag, statusEl) {
    if (!requiredTag) return;
    var el = (typeof statusEl === 'string')
      ? document.getElementById(statusEl)
      : statusEl;

    function setStatus(msg) {
      if (el) el.textContent = msg;
    }

    fetch('/pages.json')
      .then(function(r) { return r.json(); })
      .then(function(data) {
        if (!Array.isArray(data)) throw new Error('索引格式错误');
        var list = data.filter(function(p) {
          return Array.isArray(p.tags)
            && p.tags.indexOf(requiredTag) !== -1
            && p.tags.indexOf('管理') === -1
            && p.tags.indexOf('功能') === -1
            && p.tags.indexOf('总览') === -1;
        });
        if (!list.length) {
          setStatus('暂无可用' + requiredTag + '。');
          return;
        }
        var index = Math.floor(Math.random() * list.length);
        window.location.replace(list[index].path);
      })
      .catch(function() {
        setStatus('⚠️ 索引加载失败。');
      });
  };
})();

/* ==============================================================
   M8: 账号系统
   ============================================================== */
(function M8_account() {
  'use strict';

  var esc = window.fw.esc;

  var header = document.querySelector('.site-header');
  if (!header) return;

  var currentUser = null;
  var authMode = 'login';

  var accountArea = document.createElement('div');
  accountArea.className = 'account-area';
  accountArea.id = 'accountArea';
  header.appendChild(accountArea);

  if (!document.getElementById('authModal')) {
    var modalHTML =
      '<div class="auth-modal" id="authModal" hidden>' +
        '<div class="auth-box">' +
          '<h3 id="authTitle">登录</h3>' +
          '<div class="auth-row"><input type="text" id="authUsername" placeholder="用户名" autocomplete="username"></div>' +
          '<div class="auth-row"><input type="password" id="authPassword" placeholder="密码" autocomplete="current-password"></div>' +
          '<div class="auth-row auth-agree-row" id="authAgreeRow" hidden>' +
            '<label class="auth-agree-label">' +
              '<input type="checkbox" id="authAgreeCheck">' +
              '<span>我已阅读并同意 ' +
                '<a href="/terms.html" target="_blank" rel="noopener">《用户服务协议》</a>' +
                ' 和 ' +
                '<a href="/privacy.html" target="_blank" rel="noopener">《隐私政策》</a>' +
              '</span>' +
            '</label>' +
          '</div>' +
          '<div style="position:absolute;left:-9999px;top:-9999px;" aria-hidden="true">' +
            '<input type="text" id="authHoneypot" name="website" tabindex="-1" autocomplete="off">' +
          '</div>' +
          '<div class="auth-error" id="authError"></div>' +
          '<div class="auth-actions">' +
            '<button type="button" class="acc-btn" id="authCancel">取消</button>' +
            '<button type="button" class="acc-btn primary" id="authSubmit">登录</button>' +
          '</div>' +
          '<div class="auth-switch" id="authSwitch"></div>' +
        '</div>' +
      '</div>';
    document.body.insertAdjacentHTML('beforeend', modalHTML);
  }

  var authModal  = document.getElementById('authModal');
  var authTitle  = document.getElementById('authTitle');
  var authUser   = document.getElementById('authUsername');
  var authPass   = document.getElementById('authPassword');
  var authError  = document.getElementById('authError');
  var authCancel = document.getElementById('authCancel');
  var authSubmit = document.getElementById('authSubmit');

  function renderAccountArea() {
    if (currentUser) {
      var avatarHtml;
      if (currentUser.avatar_url) {
        avatarHtml = '<img class="acc-avatar" src="' + esc(currentUser.avatar_url) + '" alt="">';
      } else {
        avatarHtml = window.fw.renderAvatar(currentUser.username, 'acc-avatar', false);
      }
      accountArea.innerHTML =
        '<a href="/users/' + encodeURIComponent(currentUser.username) + '" class="acc-user" style="text-decoration:none;color:inherit;">' +
          avatarHtml +
          '<span class="acc-name">' + esc(currentUser.username) + '</span>' +
        '</a>';
      // 退出按钮已移除，退出功能在个人页面的“设置”里
    } else {
      accountArea.innerHTML =
        '<button type="button" class="acc-btn" id="accLogin">登录</button>' +
        '<button type="button" class="acc-btn primary" id="accRegister">注册</button>';
      document.getElementById('accLogin').addEventListener('click', function() { openAuth('login'); });
      document.getElementById('accRegister').addEventListener('click', function() { openAuth('register'); });
    }
    window.dispatchEvent(new CustomEvent('authchange', { detail: { user: currentUser } }));
  }

  function openAuth(mode) {
    window._authOpenedAt = Date.now();
    window._turnstileToken = null;
    authMode = mode;
    authTitle.textContent = mode === 'login' ? '登录' : '注册';
    authSubmit.textContent = mode === 'login' ? '登录' : '注册';

    document.getElementById('authSwitch').innerHTML = mode === 'login'
      ? '还没有账号？<a id="authSwitchLink">去注册</a>'
      : '已有账号？<a id="authSwitchLink">去登录</a>';
    document.getElementById('authSwitchLink').addEventListener('click', function() {
      openAuth(mode === 'login' ? 'register' : 'login');
    });

    var agreeRow   = document.getElementById('authAgreeRow');
    var agreeCheck = document.getElementById('authAgreeCheck');

    //  先清掉旧的 Turnstile 容器
    var oldTS = document.getElementById('authTurnstileRow');
    if (oldTS) oldTS.remove();

    if (mode === 'register') {
      //  动态加载 Turnstile 脚本（只在注册时加载）
      if (!document.getElementById('cf-turnstile-script')) {
        var s = document.createElement('script');
        s.id = 'cf-turnstile-script';
        s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
        s.async = true;
        s.defer = true;
        document.head.appendChild(s);
      }
      //  动态插入 Turnstile 容器
      var tsRow = document.createElement('div');
      tsRow.className = 'auth-row';
      tsRow.id = 'authTurnstileRow';
      tsRow.innerHTML =
        '<div class="cf-turnstile" ' +
          'data-sitekey="0x4AAAAAAE8tJGI6EDjjLnMO" ' +
          'data-callback="onTurnstileSuccess" ' +
          'data-expired-callback="onTurnstileExpire" ' +
          'data-error-callback="onTurnstileError">' +
        '</div>';

      // 插在密码行之后、勾选行之前
      var passRow = authPass.parentNode;
      passRow.parentNode.insertBefore(tsRow, passRow.nextSibling);

      //  通知 Turnstile 脚本渲染新容器
      if (window.turnstile && typeof window.turnstile.render === 'function') {
        try { window.turnstile.render(tsRow.querySelector('.cf-turnstile')); } catch (e) {}
      }

      agreeRow.hidden = false;
      agreeCheck.checked = false;
      authSubmit.disabled = true;
    } else {
      agreeRow.hidden = true;
      agreeCheck.checked = false;
      authSubmit.disabled = false;
    }

    authError.textContent = '';
    authUser.value = '';
    authPass.value = '';
    authModal.hidden = false;
    authUser.focus();
  }

  //  注册时，勾选 + Turnstile 状态控制提交按钮
  (function bindRegisterControls() {
    var agreeCheck = document.getElementById('authAgreeCheck');

    function updateSubmitState() {
      if (authMode !== 'register') return;
      authSubmit.disabled = !agreeCheck.checked || !window._turnstileToken;
    }

    agreeCheck.addEventListener('change', updateSubmitState);

    window.onTurnstileSuccess = function(token) {
      window._turnstileToken = token;
      updateSubmitState();
    };
    window.onTurnstileExpire = function() {
      window._turnstileToken = null;
      updateSubmitState();
    };
    window.onTurnstileError = function() {
      window._turnstileToken = null;
      updateSubmitState();
    };
  })();

  function closeAuth() { authModal.hidden = true; }

  authCancel.addEventListener('click', closeAuth);
  authModal.addEventListener('click', function(e) {
    if (e.target === authModal) closeAuth();
  });

  function apiPost(path, body) {
    return fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function(r) {
      return r.json().then(function(data) { return { ok: r.ok, data: data }; });
    });
  }

  authSubmit.addEventListener('click', function() {
    var u = authUser.value.trim();
    var p = authPass.value;

    if (authMode === 'login') {
      if (!u || !p) { authError.textContent = '请填写用户名和密码'; return; }
      authSubmit.disabled = true;
      authSubmit.textContent = '提交中…';
      authError.textContent = '';

      apiPost('/api/login', { username: u, password: p })
        .then(function(res) {
          if (res.ok && res.data.user) {
            currentUser = res.data.user;
            renderAccountArea();
            closeAuth();
          } else {
            authError.textContent = (res.data && res.data.error) || '操作失败';
          }
        })
        .catch(function(e) { authError.textContent = '网络错误：' + e.message; })
        .finally(function() {
          authSubmit.disabled = false;
          authSubmit.textContent = '登录';
        });
      return;
    }

    // ---- 注册 ----
    if (!u || u.length < 3 || u.length > 20) { authError.textContent = '用户名需 3-20 个字符'; return; }
    if (!/^[a-zA-Z0-9_]+$/.test(u)) { authError.textContent = '用户名只能包含字母、数字、下划线'; return; }
    if (/^\d+$/.test(u)) { authError.textContent = '用户名不能全是数字'; return; }
    if (!p || p.length < 6) { authError.textContent = '密码至少 6 位'; return; }
    if (!document.getElementById('authAgreeCheck').checked) { authError.textContent = '请先同意用户协议和隐私政策'; return; }
    if (!window._turnstileToken) { authError.textContent = '请完成人机验证'; return; }
    if (Date.now() - (window._authOpenedAt || 0) < 1500) { authError.textContent = '操作过快，请稍后再试'; return; }

    var honeypot = document.getElementById('authHoneypot').value;
    if (honeypot) { authError.textContent = '注册失败'; return; }

    authSubmit.disabled = true;
    authSubmit.textContent = '注册中…';
    authError.textContent = '';

    apiPost('/api/register', {
      username: u,
      password: p,
      website: honeypot,
      turnstileToken: window._turnstileToken
    })
    .then(function(res) {
      if (res.ok && res.data.user) {
        currentUser = res.data.user;
        renderAccountArea();
        closeAuth();
      } else {
        authError.textContent = (res.data && res.data.error) || '注册失败';
        authSubmit.disabled = false;
        authSubmit.textContent = '注册';
        window._turnstileToken = null;
        if (window.turnstile) window.turnstile.reset();
      }
    })
    .catch(function(e) {
      authError.textContent = '网络错误：' + e.message;
      authSubmit.disabled = false;
      authSubmit.textContent = '注册';
    });
  });

  window.fw.openAuth = openAuth;
  window.fw.getCurrentUser = function() { return currentUser; };

  // ---- 全局状态 ----
  window.fw.roles = {
    activeUserIds: [], activeUsernames: [], avatars: {},
    owners: [], admins: [], formerOwners: [],
    avatarsById: {}, ownersById: [], adminsById: [], formerOwnersById: []
  };
  window.fw.rolesLoaded = false;
  window.fw.rolesLoadFailed = false;

  // ---- 并行拉取：用户信息 + 全站角色（角色接口带 60 秒 CDN 缓存） ----
  window.fw.rolesReady = Promise.all([
    fetch('/api/bootstrap', { credentials: 'same-origin' })
      .then(function(r) { return r.json(); })
      .catch(function() { return { user: null }; }),
    fetch('/api/roles', { credentials: 'same-origin' })
      .then(function(r) { return r.json(); })
      .catch(function() { return { roles: null }; })
  ])
    .then(function(results) {
      var bootstrapData = results[0] || {};
      var rolesData     = results[1] || {};

      // ---- user ----
      currentUser = bootstrapData.user || null;
      renderAccountArea();

      // ---- roles ----
      var r = rolesData.roles;
      if (!r) {
        window.fw.rolesLoadFailed = true;
      } else {
        window.fw.roles = {
          activeUserIds:   r.activeUserIds || [],
          activeUsernames: r.activeUsernames || [],
          avatars:         r.avatars || {},
          owners:          r.owners || [],
          admins:          r.admins || [],
          formerOwners:    r.formerOwners || [],
          //  按 ID 索引
          avatarsById:     r.avatarsById || {},
          ownersById:      r.ownersById || [],
          adminsById:      r.adminsById || [],
          formerOwnersById: r.formerOwnersById || []
        };
      }
      window.fw.rolesLoaded = true;

      //  沙盒站暂时只对站长开放：登录用户是站长时才显示侧栏链接
      (function toggleSandboxNav() {
        var item = document.getElementById('navSandboxItem');
        if (!item) return;
        var isOwner = currentUser && currentUser.is_owner === true;
        item.hidden = !isOwner;
      })();
    })
    .catch(function() {
      currentUser = null;
      renderAccountArea();
      window.fw.rolesLoaded = true;
      window.fw.rolesLoadFailed = true;
    });

  window.fw.authorIsAlive = function(record) {
    if (!record) return false;
    var r = window.fw.roles || { activeUserIds: [], activeUsernames: [] };
    if (record.authorId != null) {
      return r.activeUserIds.indexOf(record.authorId) !== -1;
    }
    if (record.author) {
      return r.activeUsernames.indexOf(record.author) !== -1;
    }
    return false;
  };

  window.fw.renderAvatar = function(name, cssClass, isDeleted, userId) {
    var r = window.fw.roles || { avatars: {}, avatarsById: {} };

    if (isDeleted) {
      return '<div class="' + cssClass + ' is-deleted" style="background:#333;color:#666;">×</div>';
    }

    //  优先按 id 查；没有 id 再按用户名
    var avatarUrl = null;
    if (userId != null && r.avatarsById && r.avatarsById[userId]) {
      avatarUrl = r.avatarsById[userId];
    } else if (r.avatars && r.avatars[name]) {
      avatarUrl = r.avatars[name];
    }

    if (avatarUrl) {
      return '<img class="' + cssClass + '" src="' + esc(avatarUrl) + '" alt="">';
    }

    var safeName = name || '?';
    var initial = safeName.charAt(0).toUpperCase();
    var hue = 0;
    for (var i = 0; i < safeName.length; i++) {
      hue = (hue * 31 + safeName.charCodeAt(i)) % 360;
    }
    return '<div class="' + cssClass + '" style="background:hsl(' + hue + ',55%,38%)">' + esc(initial) + '</div>';
  };

  window.fw.displayName = function(name, userId) {
    if (!name) return '';
    var r = window.fw.roles || {
      owners: [], admins: [], formerOwners: [],
      ownersById: [], adminsById: [], formerOwnersById: []
    };

    var tag = '';

    //  有 id 优先按 id 匹配
    if (userId != null) {
      if (r.ownersById && r.ownersById.indexOf(userId) !== -1) {
        tag = '<span class="role-tag owner">站长</span>';
      } else if (r.formerOwnersById && r.formerOwnersById.indexOf(userId) !== -1) {
        tag = '<span class="role-tag former-owner">旧站长</span>';
      } else if (r.adminsById && r.adminsById.indexOf(userId) !== -1) {
        tag = '<span class="role-tag admin">管理员</span>';
      }
    } else {
      // 无 id 退回按名字（会有同名风险）
      if (r.owners.indexOf(name) !== -1) {
        tag = '<span class="role-tag owner">站长</span>';
      } else if (r.formerOwners.indexOf(name) !== -1) {
        tag = '<span class="role-tag former-owner">旧站长</span>';
      } else if (r.admins.indexOf(name) !== -1) {
        tag = '<span class="role-tag admin">管理员</span>';
      }
    }

    return esc(name) + tag;
  };
})();


/* ==============================================================
   M9: 页面底部工具卡片
   ============================================================== */
(function M9_pageActions() {
  'use strict';

  var esc = window.fw.esc;

  var pagePath = location.pathname;
  if (pagePath === '/' || pagePath === '') pagePath = '/start.html';
  if (!/\.html?$/i.test(pagePath)) pagePath = pagePath + '.html';

  function normalizePath(p) {
    return String(p || '')
      .replace(/^\//, '')
      .replace(/\.html?$/i, '');
  }

  fetch('/pages.json')
    .then(function(r) { return r.json(); })
    .then(function(pages) {
      if (!Array.isArray(pages)) return;

      var record = null;
      var current = normalizePath(pagePath);
      for (var i = 0; i < pages.length; i++) {
        if (normalizePath(pages[i].path) === current) {
          record = pages[i];
          break;
        }
      }
      if (!record) return;

      var container = document.querySelector('.page-container');
      if (!container) return;

      // 讨论跳转到独立论坛页，带 path 参数
      var forumUrl = '/forum.html?path=' + encodeURIComponent(pagePath);

      var html =
        '<div class="page-action-cards">' +
          '<button type="button" class="page-action-card" id="paRate">评分</button>' +
          '<button type="button" class="page-action-card" id="paEdit">编辑</button>' +
          '<button type="button" class="page-action-card" id="paAuthor">作者</button>' +
          '<a href="' + esc(forumUrl) + '" class="page-action-card">讨论</a>' +
          '<button type="button" class="page-action-card" id="paBacklinks">反向链接</button>' +
          '<button type="button" class="page-action-card" id="paSource">展示源代码</button>' +
        '</div>' +
        '<div class="page-rate-panel" id="paRatePanel" hidden>' +
          '<div class="rate-row">' +
            '<div class="rate-score" id="paRateScore">…</div>' +
            '<button type="button" class="rate-btn" id="paRateUp" title="+1">+</button>' +
            '<button type="button" class="rate-btn" id="paRateDown" title="-1">−</button>' +
            '<button type="button" class="rate-btn" id="paRateNone" title="取消评分">✕</button>' +
          '</div>' +
          '<div class="rate-raters-toggle" id="paRateRatersToggle">+ 为此页评分的人（0）</div>' +
          '<div class="rate-raters" id="paRateRaters" hidden></div>' +
        '</div>' +
        '<div class="page-backlinks-panel" id="paBacklinksPanel" hidden></div>' +
        '<div class="page-edit-panel" id="paEditPanel" hidden>' +
          '<button type="button" class="page-edit-action" id="paEditInSandbox">在沙盒站内编辑</button>' +
          '<button type="button" class="page-edit-action" id="paAdminOptions">管理员选项</button>' +
          '<button type="button" class="page-edit-action danger" id="paAuthorArchive">移至旧页面</button>' +
        '</div>' +
        '<div class="page-admin-panel" id="paAdminPanel" hidden>' +
          '<button type="button" class="page-admin-action" id="paMoveToTrimmed">移至保留页面</button>' +
          '<button type="button" class="page-admin-action" id="paMoveToOld">移至旧页面</button>' +
          '<button type="button" class="page-admin-action" id="paAllowMove">允许移动</button>' +
          '<button type="button" class="page-admin-action danger" id="paDeleteForever">删除页面</button>' +
        '</div>' +
        '<div class="page-author-block" id="paAuthorBlock" hidden></div>' +
        '<div class="page-source-block" id="paSourceBlock" hidden>' +
          '<div class="page-source-header">' +
            '<span>页面源代码 · ' + esc(pagePath) + '</span>' +
            '<button type="button" class="page-source-close" id="paSourceClose">✕</button>' +
          '</div>' +
          '<pre class="page-source-pre" id="paSourcePre">正在加载…</pre>' +
        '</div>' +
        '<div class="auth-modal" id="paCoauthorModal" hidden>' +
          '<div class="auth-box">' +
            '<h3>添加共同创作者</h3>' +
            '<div class="auth-row">' +
              '<input type="text" id="paCoauthorInput" placeholder="用户名 或 用户 ID" autocomplete="off">' +
            '</div>' +
            '<div class="auth-row">' +
              '<input type="text" id="paCoauthorLabel" placeholder="自定义标签（2-5 字）" autocomplete="off" maxlength="5">' +
            '</div>' +
            '<div class="auth-error" id="paCoauthorError"></div>' +
            '<div class="auth-actions">' +
              '<button type="button" class="acc-btn" id="paCoauthorCancel">取消</button>' +
              '<button type="button" class="acc-btn primary" id="paCoauthorSubmit">添加</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '</div>';

      container.insertAdjacentHTML('beforeend', html);
      //  注入页面自定义的编辑面板按钮
      //   页面通过 window.fw.pageExtraEditActions = [{ id, label, danger? }] 声明
      function closeAllBlocks(exceptId) {
        ['paEditPanel', 'paAdminPanel', 'paAuthorBlock', 'paSourceBlock',
         'paRatePanel', 'paBacklinksPanel'].forEach(function(id) {
          if (id === exceptId) return;
          var el = document.getElementById(id);
          if (el) el.hidden = true;
        });
      }

      // ---------- 作者按钮 ----------
      var authorBtn = document.getElementById('paAuthor');
      var authorBlock = document.getElementById('paAuthorBlock');


      function renderAuthorBlock() {
        try {
          var authors = [];
          if (record.author) {
            authors.push({ name: record.author, primary: true, label: '原作者' });
          }
          if (Array.isArray(record.coAuthors)) {
            record.coAuthors.forEach(function(ca) {
              if (!ca) return;
              var n, l, id;
              if (typeof ca === 'string') {
                n = ca; l = '共同创作者'; id = null;
              } else if (ca && ca.name) {
                n = ca.name;
                l = ca.label || '共同创作者';
                id = (ca.id != null) ? ca.id : null;
              } else {
                return;
              }
              if (n && n !== record.author) {
                authors.push({ name: n, primary: false, label: l, id: id });
              }
            });
          }

          if (!authors.length) {
            authorBlock.innerHTML =
              '<div class="page-author-header"><span>本页作者</span></div>' +
              '<div class="page-author-empty">暂无作者信息</div>';
            return;
          }

          var cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
          //  只认 authorId；用户名可被重新注册，author 只是历史显示快照
          var isAuthor = cu && record.authorId != null && record.authorId === cu.id;

          var rolesLoadFailed = window.fw.rolesLoadFailed === true;

          //  先算出每个人是否已注销
          var entries = authors.map(function(a) {
            var isDeleted = false;
            if (!rolesLoadFailed && window.fw.rolesLoaded) {
              var isAlive;
              if (a.primary) {
                isAlive = window.fw.authorIsAlive({
                  authorId: record.authorId,
                  author: a.name
                });
              } else if (a.id != null) {
                var rr = window.fw.roles || { activeUserIds: [] };
                isAlive = rr.activeUserIds.indexOf(a.id) !== -1;
              } else {
                var rr2 = window.fw.roles || { activeUsernames: [] };
                isAlive = rr2.activeUsernames.indexOf(a.name) !== -1;
              }
              isDeleted = !isAlive;
            }
            return Object.assign({}, a, { isDeleted: isDeleted });
          });

          var primaryIsDeleted = entries.some(function(e) {
            return e.primary && e.isDeleted;
          });
          var hasCoAuthors = entries.some(function(e) { return !e.primary; });
          var canManage = isAuthor && !primaryIsDeleted;

          //  删除模式状态：存在 authorBlock 的 class 上，跨渲染保留
          var removeMode = authorBlock.classList.contains('author-remove-mode');

          // 右上角：删除共同创作者 按钮
          var headerRight = '';
          if (canManage && hasCoAuthors) {
            headerRight =
              '<button type="button" class="page-author-remove-toggle' +
                (removeMode ? ' active' : '') + '" id="paRemoveToggle">' +
                (removeMode ? '完成' : '删除共同创作者') +
              '</button>';
          }

          var html =
            '<div class="page-author-header">' +
              '<span>本页作者</span>' +
              headerRight +
            '</div>' +
            '<div class="page-author-list' + (removeMode ? ' remove-mode' : '') + '">';

          entries.forEach(function(a) {
            var nameHtml = a.isDeleted ? 'de-registered' : esc(a.name);

            var avatarHtml = (typeof window.fw.renderAvatar === 'function')
              ? window.fw.renderAvatar(a.name, 'page-author-avatar', a.isDeleted, a.id)
              : '<div class="page-author-avatar">' +
                  esc((a.name || '?').charAt(0).toUpperCase()) +
                '</div>';

            var innerContent =
              avatarHtml +
              '<span class="page-author-name' + (a.isDeleted ? ' deleted-user' : '') + '">' +
                nameHtml +
              '</span>' +
              '<span class="page-author-badge ' + (a.primary ? 'primary' : 'co') + '">' +
                esc(a.primary ? '原作者' : (a.label || '共同创作者')) +
              '</span>';

            if (a.isDeleted) {
              // 已注销：不可点击，避免指向可能存在的同名新用户
              html += '<span class="page-author-item is-deleted" title="作者已注销">' +
                '<span class="page-author-inner">' + innerContent + '</span>' +
              '</span>';
            } else {
              html += '<span class="page-author-item">' +
                '<a class="page-author-inner" href="/users/' +
                  encodeURIComponent(a.name) + '">' +
                  innerContent +
                '</a>';
              //  共同创作者右侧的移除按钮（默认隐藏，remove-mode 时显示）
              if (!a.primary) {
                html += '<button type="button" class="page-author-remove"' +
                  ' data-name="' + esc(a.name) + '"' +
                  (a.id != null ? ' data-id="' + a.id + '"' : '') +
                  ' title="移除共同创作者">−</button>';
              }
              html += '</span>';
            }
          });

          // + 添加按钮放最后（删除模式下隐藏）
          if (canManage) {
            html += '<button type="button" class="page-author-add" id="paAddCoauthor"' +
              (removeMode ? ' hidden' : '') +
              ' title="添加共同创作者">+</button>';
          }

          html += '</div>';
          authorBlock.innerHTML = html;

          // 绑定 + 按钮
          var addBtn = document.getElementById('paAddCoauthor');
          if (addBtn) {
            addBtn.addEventListener('click', function(e) {
              e.preventDefault();
              openCoauthorModal();
            });
          }

          // 绑定「删除共同创作者 / 完成」切换
          var removeToggle = document.getElementById('paRemoveToggle');
          var listEl = authorBlock.querySelector('.page-author-list');
          if (removeToggle && listEl) {
            removeToggle.addEventListener('click', function() {
              var nowRemove = !authorBlock.classList.contains('author-remove-mode');
              authorBlock.classList.toggle('author-remove-mode', nowRemove);
              listEl.classList.toggle('remove-mode', nowRemove);
              removeToggle.textContent = nowRemove ? '完成' : '删除共同创作者';
              removeToggle.classList.toggle('active', nowRemove);
              if (addBtn) addBtn.hidden = nowRemove;
            });
          }

          // 绑定所有 − 按钮
          var removeBtns = authorBlock.querySelectorAll('.page-author-remove');
          for (var ri = 0; ri < removeBtns.length; ri++) {
            removeBtns[ri].addEventListener('click', function(e) {
              e.preventDefault();
              e.stopPropagation();
              var name = this.getAttribute('data-name');
              var idStr = this.getAttribute('data-id');
              var uid = idStr ? parseInt(idStr, 10) : null;
              if (uid != null && !Number.isFinite(uid)) uid = null;
              removeCoauthor(name, uid, this);
            });
          }

          //  移除共同创作者：直接执行，不弹窗
          function removeCoauthor(name, uid, btn) {
            if (!name) return;
            btn.disabled = true;
            var oldText = btn.textContent;
            btn.textContent = '…';

            fetch('/api/remove-coauthor', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: pagePath, name: name, userId: uid })
            })
            .then(function(r) {
              return r.json().then(function(d) { return { ok: r.ok, data: d }; });
            })
            .then(async function(res) {
              if (res.ok && res.data.success) {
                // 本地移除，避免整页刷新
                record.coAuthors = (record.coAuthors || []).filter(function(ca) {
                  var n = typeof ca === 'string' ? ca : (ca && ca.name);
                  return n !== name;
                });
                renderAuthorBlock();   // 自动保持 remove-mode（状态在 authorBlock class 上）
              } else {
                await fw.ui.alert('移除失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
                btn.disabled = false;
                btn.textContent = oldText;
              }
            })
            .catch(async function(e) {
              await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
              btn.disabled = false;
              btn.textContent = oldText;
            });
          }

        } catch (err) {
          console.error('[renderAuthorBlock] 渲染失败:', err);
          authorBlock.innerHTML =
            '<div class="page-author-header"><span>本页作者</span></div>' +
            '<div class="page-author-empty">渲染失败：' + esc(err.message || String(err)) + '</div>';
        }
      }

      authorBtn.addEventListener('click', function() {
        var willOpen = authorBlock.hidden;
        closeAllBlocks('paAuthorBlock');
        if (!willOpen) {
          authorBlock.hidden = true;
          return;
        }
        authorBlock.hidden = false;

        renderAuthorBlock();

        if (window.fw.rolesReady && !window.fw.rolesLoaded) {
          window.fw.rolesReady.then(function() {
            if (!authorBlock.hidden) renderAuthorBlock();
          }).catch(function(e) { console.error('[fw] pages.json 加载失败:', e); });
        }
      });

      // ---------- 添加共同创作者弹窗 ----------
      var coauthorModal  = document.getElementById('paCoauthorModal');
      var coauthorInput  = document.getElementById('paCoauthorInput');
      var coauthorLabel  = document.getElementById('paCoauthorLabel');
      var coauthorError  = document.getElementById('paCoauthorError');
      var coauthorCancel = document.getElementById('paCoauthorCancel');
      var coauthorSubmit = document.getElementById('paCoauthorSubmit');

      function openCoauthorModal() {
        coauthorInput.value = '';
        coauthorLabel.value = '';
        coauthorError.textContent = '';
        coauthorModal.hidden = false;
        coauthorInput.focus();
      }
      function closeCoauthorModal() { coauthorModal.hidden = true; }

      coauthorCancel.addEventListener('click', closeCoauthorModal);
      coauthorModal.addEventListener('click', function(e) {
        if (e.target === coauthorModal) closeCoauthorModal();
      });

      coauthorSubmit.addEventListener('click', function() {
        var input = coauthorInput.value.trim();
        var label = coauthorLabel.value.trim();

        if (!input) { coauthorError.textContent = '请输入用户名或用户 ID'; return; }
        if (label && (label.length < 2 || label.length > 5)) {
          coauthorError.textContent = '标签长度需 2-5 个字';
          return;
        }

        //  纯数字 → 当作 id；否则当用户名
        var payload;
        if (/^\d+$/.test(input)) {
          payload = { path: pagePath, userId: parseInt(input, 10), label: label };
        } else {
          payload = { path: pagePath, username: input, label: label };
        }

        coauthorSubmit.disabled = true;
        coauthorSubmit.textContent = '添加中…';
        coauthorError.textContent = '';

        fetch('/api/add-coauthor', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        })
        .then(function(r) {
          return r.json().then(function(d) { return { ok: r.ok, data: d }; });
        })
        .then(function(res) {
          if (res.ok && res.data.success) {
            if (!Array.isArray(record.coAuthors)) record.coAuthors = [];
            // 本地更新，避免整页刷新
            var newName = res.data.username;
            var newLabel = res.data.label || '共同创作者';
            var exists = record.coAuthors.some(function(ca) {
              var n = typeof ca === 'string' ? ca : (ca && ca.name);
              return n === newName;
            });
            if (!exists) {
              record.coAuthors.push({ name: newName, label: newLabel });
            }
            closeCoauthorModal();
            renderAuthorBlock();
          } else {
            coauthorError.textContent = (res.data && res.data.error) || '添加失败';
          }
        })
        .catch(function(e) {
          coauthorError.textContent = '网络错误：' + e.message;
        })
        .finally(function() {
          coauthorSubmit.disabled = false;
          coauthorSubmit.textContent = '添加';
        });
      });

      // ---------- 编辑按钮 ----------
      var editBtn = document.getElementById('paEdit');
      var editPanel = document.getElementById('paEditPanel');

      editBtn.addEventListener('click', async function() {
        var cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) {
          if (window.fw.openAuth) window.fw.openAuth('login');
          return;
        }
        var isAuthor = record.authorId != null && record.authorId === cu.id;
        var isOwner = cu.is_owner === true;
        if (!isAuthor && !isOwner) {
          await fw.ui.alert('只有页面作者本人或站长可以编辑此页面。', { type: 'warn' });
          return;
        }
        var willOpen = editPanel.hidden;
        closeAllBlocks('paEditPanel');
        editPanel.hidden = !willOpen;
      });

      // ---------- 在沙盒站内编辑 ----------
      var editInSandboxBtn = document.getElementById('paEditInSandbox');

      editInSandboxBtn.addEventListener('click', async function() {
        editInSandboxBtn.disabled = true;
        var oldText = editInSandboxBtn.textContent;
        editInSandboxBtn.textContent = '创建副本中…';

        fetch('/api/edit-copy', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: pagePath })
        })
        .then(function(r) {
          return r.json().then(function(d) { return { ok: r.ok, data: d }; });
        })
        .then(async function(res) {
          if (res.ok && res.data.success) {
            var editUrl = '/sandbox?edit=' + encodeURIComponent(res.data.draftPath);
            location.href = editUrl;
          } else {
            await fw.ui.alert('创建副本失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
            editInSandboxBtn.disabled = false;
            editInSandboxBtn.textContent = oldText;
          }
        })
        .catch(async function(e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          editInSandboxBtn.disabled = false;
          editInSandboxBtn.textContent = oldText;
        });
      });

      // ---------- 原作者：移至旧页面 ----------
      var authorArchiveBtn = document.getElementById('paAuthorArchive');

      authorArchiveBtn.addEventListener('click', async function() {
        var cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) { if (window.fw.openAuth) window.fw.openAuth('login'); return; }
        var isAuthor = record.authorId != null && record.authorId === cu.id;
        var isOwner = cu.is_owner === true;
        if (!isAuthor && !isOwner) {
          await fw.ui.alert('只有页面作者本人或站长可以操作。', { type: 'warn' });
          return;
        }

        if (!await fw.ui.confirm(
          '页面：' + pagePath + '\n\n确定继续？',
          { title: '移至旧页面', type: 'warn' }
        )) return;

        authorArchiveBtn.disabled = true;
        var oldText = authorArchiveBtn.textContent;
        authorArchiveBtn.textContent = '处理中…';

        fetch('/api/move-page', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: pagePath, target: 'old' })
        })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(async function(res) {
          if (res.ok && res.data.success) {
            if (res.data.namesSynced === false) {
              await fw.ui.alert(
                '页面已移动，但名称索引同步失败：' + (res.data.namesSyncError || '未知错误') +
                '\n\n请到 GitHub 手动检查 list-names.json。\n\n' +
                '（本次不会自动跳转，处理完请手动返回）',
                { type: 'warn' }
              );
            } else {
              await fw.ui.alert(
                '已移至旧页面：' + res.data.to + '\n\n2 秒后返回主页。',
                { type: 'success' }
              );
              setTimeout(function() { location.href = '/start.html'; }, 2000);
            }
          } else {
            await fw.ui.alert('失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
            authorArchiveBtn.disabled = false;
            authorArchiveBtn.textContent = oldText;
          }
        })
        .catch(async function(e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          authorArchiveBtn.disabled = false;
          authorArchiveBtn.textContent = oldText;
        });
      });

      // ---------- 管理员选项 ----------
      var adminOptionsBtn = document.getElementById('paAdminOptions');
      var adminPanel = document.getElementById('paAdminPanel');

      function refreshAdminPanel() {
        var cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) return;

        var isOwner = cu.is_owner === true;
        var isAdmin = cu.is_admin === true;
        var isAuthor = record.authorId != null && record.authorId === cu.id;

        document.getElementById('paMoveToTrimmed').hidden = !(isOwner || isAdmin);
        document.getElementById('paMoveToOld').hidden = !(isOwner || isAdmin);
        document.getElementById('paDeleteForever').hidden = !isOwner;

        var allowMoveBtn = document.getElementById('paAllowMove');
        if (isOwner && isAuthor && !record.allowMoveByAdmin) {
          allowMoveBtn.hidden = false;
        } else {
          allowMoveBtn.hidden = true;
        }
      }

      adminOptionsBtn.addEventListener('click', async function() {
        var cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) { if (window.fw.openAuth) window.fw.openAuth('login'); return; }

        var isOwner = cu.is_owner === true;
        var isAdmin = cu.is_admin === true;
        if (!isOwner && !isAdmin) {
          await fw.ui.alert('只有管理员或站长可以使用管理员选项。', { type: 'warn' });
          return;
        }

        adminPanel.hidden = !adminPanel.hidden;
        if (!adminPanel.hidden) refreshAdminPanel();
      });

      async function doMove(target) {
        var cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) return;

        var label = target === 'trimmed' ? '保留页面' : '旧页面';

        var isOwner = cu.is_owner === true;
        var note = isOwner
          ? '站长操作将直接执行，无需投票。'
          : '管理员操作需要 2 位管理员同意才能执行。';

        if (!await fw.ui.confirm(
          '页面：' + pagePath + '\n\n' + note + '\n\n确定继续？',
          { title: '移至' + label, type: 'warn' }
        )) return;

        fetch('/api/move-page', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: pagePath, target: target })
        })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(async function(res) {
          if (res.ok && res.data.success) {
            if (res.data.namesSynced === false) {
              await fw.ui.alert(
                '页面已移动，但名称索引同步失败：' + (res.data.namesSyncError || '未知错误') +
                '\n\n请到 GitHub 手动检查 list-names.json。\n\n' +
                '（本次不会自动跳转，处理完请手动返回）',
                { type: 'warn' }
              );
            } else {
              await fw.ui.alert(
                '已移至' + label + '：' + res.data.to + '\n\n2 秒后返回主页。',
                { type: 'success' }
              );
              setTimeout(function() { location.href = '/start.html'; }, 2000);
            }
          } else if (res.ok && res.data.voted) {
            await fw.ui.alert(
              res.data.message + '\n\n当前同意：' + res.data.currentVotes.join('、'),
              { type: 'info' }
            );
          } else {
            await fw.ui.alert('失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
          }
        })
        .catch(async function(e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        });
      }

      document.getElementById('paMoveToTrimmed').addEventListener('click', function() { doMove('trimmed'); });
      document.getElementById('paMoveToOld').addEventListener('click', function() { doMove('old'); });

      document.getElementById('paDeleteForever').addEventListener('click', async function() {
        if (!await fw.ui.confirm(
          '页面：' + pagePath + '\n\n' +
          '此操作不可撤销，HTML 文件和 pages.json 记录都会被永久删除。\n\n' +
          '确定继续？',
          { title: '删除页面', type: 'danger' }
        )) return;

        if (!await fw.ui.confirm(
          '真的要删除这个页面吗？',
          { title: '最终确认', type: 'danger' }
        )) return;

        var btn = this;
        btn.disabled = true;
        btn.textContent = '删除中…';

        fetch('/api/delete-page', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: pagePath })
        })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(async function(res) {
          if (res.ok && res.data.success) {
            await fw.ui.alert('页面已删除。\n\n2 秒后返回主页。', { type: 'success' });
            setTimeout(function() { location.href = '/start.html'; }, 2000);
          } else {
            await fw.ui.alert('删除失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
            btn.disabled = false;
            btn.textContent = '删除页面';
          }
        })
        .catch(async function(e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          btn.disabled = false;
          btn.textContent = '删除页面';
        });
      });

      document.getElementById('paAllowMove').addEventListener('click', async function() {
        if (!await fw.ui.confirm(
          '授权后管理员凑够 2 票即可移动。',
          { title: '允许管理员移动', type: 'warn' }
        )) return;

        var btn = this;
        btn.disabled = true;
        btn.textContent = '授权中…';

        fetch('/api/owner-allow-move', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: pagePath })
        })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(async function(res) {
          if (res.ok) {
            await fw.ui.alert('已授权。管理员现在可以移动此页面。', { type: 'success' });
            record.allowMoveByAdmin = true;
            refreshAdminPanel();
          } else {
            await fw.ui.alert('失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
            btn.disabled = false;
            btn.textContent = '允许移动';
          }
        })
        .catch(async function(e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          btn.disabled = false;
          btn.textContent = '允许移动';
        });
      });

      // ---------- 展示源代码 ----------
      var sourceBtn   = document.getElementById('paSource');
      var sourceBlock = document.getElementById('paSourceBlock');
      var sourcePre   = document.getElementById('paSourcePre');
      var sourceClose = document.getElementById('paSourceClose');
      var sourceLoaded = false;

      sourceBtn.addEventListener('click', function() {
        var willOpen = sourceBlock.hidden;
        closeAllBlocks('paSourceBlock');
        if (!willOpen) {
          sourceBlock.hidden = true;
          return;
        }
        sourceBlock.hidden = false;
        if (sourceLoaded) return;

        sourcePre.textContent = '正在加载…';
        fetch('/api/page-source?path=' + encodeURIComponent(pagePath))
          .then(function(r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.text();
          })
          .then(function(text) {
            sourcePre.textContent = text;
            sourceLoaded = true;
          })
          .catch(function(e) {
            sourcePre.textContent = '加载失败：' + e.message;
          });
      });

      sourceClose.addEventListener('click', function() {
        sourceBlock.hidden = true;
      });
      // ---------- 评分 ----------
      var rateBtn = document.getElementById('paRate');
      var ratePanel = document.getElementById('paRatePanel');
      var rateScoreEl = document.getElementById('paRateScore');
      var rateUpBtn = document.getElementById('paRateUp');
      var rateDownBtn = document.getElementById('paRateDown');
      var rateNoneBtn = document.getElementById('paRateNone');
      var rateRatersToggle = document.getElementById('paRateRatersToggle');
      var rateRatersBox = document.getElementById('paRateRaters');

      var rateData = null;
      var rateLoaded = false;
      var ratersOpen = false;

      function renderRate() {
        if (!rateData) { rateScoreEl.textContent = '…'; return; }

        var s = Number(rateData.score) || 0;
        rateScoreEl.textContent = s > 0 ? '+' + s : String(s);

        var my = rateData.myRating || 0;
        rateUpBtn.classList.toggle('active', my === 1);
        rateUpBtn.classList.toggle('up', my === 1);
        rateDownBtn.classList.toggle('active', my === -1);
        rateDownBtn.classList.toggle('down', my === -1);

        var raters = Array.isArray(rateData.raters) ? rateData.raters : [];
        var label = ' 为此页评分的人（' + raters.length + '）';
        rateRatersToggle.textContent = (ratersOpen ? '−' : '+') + label;

        if (!ratersOpen) return;

        if (!raters.length) {
          rateRatersBox.innerHTML = '<div class="rate-raters-empty">还没有人评分</div>';
          return;
        }

        rateRatersBox.innerHTML = raters.map(function(r) {
          var cls = r.rating > 0 ? 'up' : 'down';
          var sign = r.rating > 0 ? '+' : '';
          var nameHtml;
          if (r.username && typeof window.fw.displayName === 'function') {
            nameHtml = window.fw.displayName(r.username, r.userId);
          } else if (r.username) {
            nameHtml = esc(r.username);
          } else {
            nameHtml = '<span class="deleted-user">de-registered</span>';
          }
          return '<div class="rate-rater">' +
            '<span class="rate-rater-name">' + nameHtml + '</span>' +
            '<span class="rate-rater-score ' + cls + '">' + sign + r.rating + '</span>' +
          '</div>';
        }).join('');
      }

      function loadRateData() {
        rateScoreEl.textContent = '…';
        fetch('/api/page-ratings?path=' + encodeURIComponent(pagePath), {
          credentials: 'same-origin'
        })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(function(res) {
          if (res.ok) {
            rateData = res.data;
            rateLoaded = true;
            renderRate();
          } else {
            rateScoreEl.textContent = '—';
          }
        })
        .catch(function() { rateScoreEl.textContent = '—'; });
      }

      rateBtn.addEventListener('click', function() {
        var willOpen = ratePanel.hidden;
        closeAllBlocks('paRatePanel');
        if (!willOpen) { ratePanel.hidden = true; return; }
        ratePanel.hidden = false;
        if (!rateLoaded) loadRateData();
        else renderRate();
      });

      function submitRating(rating) {
        var cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) { if (window.fw.openAuth) window.fw.openAuth('login'); return; }

        // 再点一次相同的 → 取消
        var send = rating;
        if (rateData && rateData.myRating === rating) send = 0;

        fetch('/api/page-ratings', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: pagePath, rating: send })
        })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(function(res) {
          if (res.ok) {
            rateData = {
              score: res.data.score,
              count: res.data.count,
              myRating: res.data.myRating,
              raters: res.data.raters
            };
            rateLoaded = true;
            renderRate();
          } else {
            alert('评分失败：' + ((res.data && res.data.error) || '未知错误'));
          }
        })
        .catch(function(e) { alert('网络错误：' + e.message); });
      }

      rateUpBtn.addEventListener('click', function() { submitRating(1); });
      rateDownBtn.addEventListener('click', function() { submitRating(-1); });
      rateNoneBtn.addEventListener('click', function() { submitRating(0); });

      rateRatersToggle.addEventListener('click', function() {
        ratersOpen = !ratersOpen;
        rateRatersBox.hidden = !ratersOpen;
        renderRate();
      });

      // ---------- 反向链接 ----------
      var backlinksBtn = document.getElementById('paBacklinks');
      var backlinksPanel = document.getElementById('paBacklinksPanel');
      var backlinksLoaded = false;

      function stripTags(s) {
        return String(s == null ? '' : s).replace(/<[^>]*>/g, '');
      }

      function renderBacklinks(links) {
        var head = '<div class="backlinks-title">反向链接（' + links.length + '）</div>';

        if (!links.length) {
          backlinksPanel.innerHTML = head +
            '<div class="backlinks-empty">暂无页面链接到本页</div>';
          return;
        }

        backlinksPanel.innerHTML = head +
          '<ul class="backlinks-list">' +
            links.map(function(l) {
              var p = String(l.path || '').replace(/^\//, '');
              var title = stripTags(l.title || p);
              var authorHtml = '';
              if (l.author) {
                var nameHtml = (typeof window.fw.displayName === 'function')
                  ? window.fw.displayName(l.author, l.authorId)
                  : esc(l.author);
                authorHtml = '<span class="backlink-author">' + nameHtml + '</span>';
              }
              return '<li>' +
                '<a href="/' + esc(p) + '">' +
                  '<span class="backlink-title">' + esc(title) + '</span>' +
                  authorHtml +
                '</a>' +
              '</li>';
            }).join('') +
          '</ul>';
      }

      backlinksBtn.addEventListener('click', function() {
        var willOpen = backlinksPanel.hidden;
        closeAllBlocks('paBacklinksPanel');
        if (!willOpen) { backlinksPanel.hidden = true; return; }
        backlinksPanel.hidden = false;
        if (backlinksLoaded) return;

        backlinksPanel.innerHTML =
          '<div class="backlinks-title">反向链接</div>' +
          '<div class="backlinks-loading">正在加载…</div>';

        fetch('/api/backlinks?path=' + encodeURIComponent(pagePath), {
          credentials: 'same-origin'
        })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(function(res) {
          if (!res.ok) throw new Error((res.data && res.data.error) || '加载失败');
          renderBacklinks(res.data.backlinks || []);
          backlinksLoaded = true;
        })
        .catch(function(e) {
          backlinksPanel.innerHTML =
            '<div class="backlinks-title">反向链接</div>' +
            '<div class="backlinks-error">加载失败：' + esc(e.message) + '</div>';
        });
      });
    })
    .catch(function(e) {
      console.error('[initPageActions] 失败:', e);
    });
})();


/* ==============================================================
   M10: SPA（仅 start.html 生效）
   ============================================================== */
(function M10_spa() {
  'use strict';

  var mainNav = document.querySelector('.main-nav');
  if (!mainNav) return;

  var esc          = window.fw.esc;
  var sanitizeHtml = window.fw.sanitizeHtml;
  var escapeAttr   = window.fw.escapeAttr;

  var pages = {
    explore:  document.getElementById('page-explore'),
    world:    document.getElementById('page-world'),
    things:   document.getElementById('page-things'),
    story:    document.getElementById('page-story'),
    archives: document.getElementById('page-archives')
  };
  var links = mainNav.querySelectorAll('a');
  var valid = ['explore', 'world', 'things', 'story', 'archives'];

  function switchPage(id) {
    if (valid.indexOf(id) !== -1 && pages[id]) {
      Object.keys(pages).forEach(function(k) {
        if (pages[k]) pages[k].classList.remove('active');
      });
      pages[id].classList.add('active');
      links.forEach(function(l) {
        l.classList.remove('active');
        if (l.dataset.page === id) l.classList.add('active');
      });
      history.pushState(null, '', id === 'explore' ? '#' : '#' + id);
      return;
    }
    if (window.fw.showModal) window.fw.showModal('此内容不存在');
  }

  links.forEach(function(l) {
    l.addEventListener('click', function(e) {
      e.preventDefault();
      switchPage(this.dataset.page);
    });
  });

  window.addEventListener('hashchange', function() {
    var h = location.hash.replace('#', '');
    switchPage(h || 'explore');
  });
  if (location.hash) switchPage(location.hash.replace('#', '') || 'explore');

  // ----- 随机卡片动画 -----
  var randomCard = document.getElementById('randomCard');
  if (randomCard) {
    var l1 = document.getElementById('randomCard1');
    var l2 = document.getElementById('randomCard2');

    var rafId = null;
    var lastUpdate = 0;
    var ANIM_INTERVAL = 100;

    function stopAnim() {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    }

    if (l1 && l2) {
      var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz,.?;!@#$%^&*()_-+=[]{}';

      function randStr() {
        var s = '';
        for (var i = 0; i < 12; i++) s += chars[Math.floor(Math.random() * chars.length)];
        return s;
      }

      function tick(now) {
        if (document.hidden || randomCard.style.display === 'none') {
          rafId = null;
          return;
        }
        if (now - lastUpdate >= ANIM_INTERVAL) {
          l1.textContent = randStr();
          l2.textContent = randStr();
          lastUpdate = now;
        }
        rafId = requestAnimationFrame(tick);
      }

      function startAnim() {
        if (rafId !== null) return;
        lastUpdate = performance.now();
        rafId = requestAnimationFrame(tick);
      }

      l1.textContent = randStr();
      l2.textContent = randStr();

      document.addEventListener('visibilitychange', function() {
        if (document.hidden) {
          stopAnim();
        } else {
          startAnim();
        }
      });

      startAnim();
    }

    randomCard.addEventListener('click', function(e) {
      e.preventDefault();
      this.style.display = 'none';
      stopAnim();
      if (window.fw.showModal) window.fw.showModal('此内容不存在');
    });
  }

  // ----- 加载"新增"列表 -----
  function loadNew() {
    fetch('pages.json')
      .then(function(r) { return r.json(); })
      .then(function(data) {
        function makeFilter(tag) {
          return function(p) {
            if (!Array.isArray(p.tags)) return false;
            return p.tags.indexOf(tag) !== -1
              && p.tags.indexOf('管理') === -1
              && p.tags.indexOf('功能') === -1
              && p.tags.indexOf('总览') === -1;
          };
        }

        var cats = [
          { id: 'new-region-list', filter: makeFilter('区域') },
          { id: 'new-entity-list', filter: makeFilter('生物') },
          { id: 'new-object-list', filter: makeFilter('物品') },
          { id: 'new-story-list',  filter: makeFilter('故事') }
        ];
        cats.forEach(function(cat) {
          var ul = document.getElementById(cat.id);
          if (!ul) return;
          var items = data.filter(cat.filter).sort(function(a, b) {
            return (b.date || '').localeCompare(a.date || '');
          }).slice(0, 6);
          ul.innerHTML = items.length ? items.map(function(p) {
            return '<li><a href="' + escapeAttr(p.path) + '">' + sanitizeHtml(p.title) + '</a></li>';
          }).join('') : '<li class="placeholder-empty">—尚无数据—</li>';
        });
      })
      .catch(function(e) { console.error('[fw] pages.json 加载失败:', e); });
  }
  loadNew();

  // ----- 精品区占位切换 -----
  document.querySelectorAll('.featured-item').forEach(function(item) {
    var content     = item.querySelector('.featured-content');
    var placeholder = item.querySelector('.placeholder-empty');
    var title       = item.querySelector('.featured-title');
    var excerpt     = item.querySelector('.featured-excerpt');
    if (!content || !placeholder || !title || !excerpt) return;
    var hasData = (title.textContent.trim() || excerpt.textContent.trim());
    if (hasData) {
      content.classList.add('has-data');
      placeholder.classList.add('hidden');
    } else {
      content.classList.remove('has-data');
      placeholder.classList.remove('hidden');
    }
  });
})();