/* ==============================================================
   common.js — Face's World 维基公共脚本
   功能：动态生成侧栏、弹窗，绑定主题切换、侧栏折叠、弹窗控制
   ★ 如果页面已自定义 Header/Footer，则不覆盖
   ★ SPA 逻辑仅在存在 .main-nav 时执行（start.html 专属）
   ============================================================== */

(function() {
  'use strict';

  // ===== 0. 读取当前主题（初始状态由 theme-init.js 在 <head> 处理） =====
  // 只保留 currentTheme 供后续事件绑定使用。
  // 主题/侧栏的初始化已全部搬到 theme-init.js，避免 FOUC。
  var currentTheme = document.documentElement.getAttribute('data-theme');

  // ===== 1. 动态注入 Header =====
  var headerEl = document.querySelector('.site-header');
  var isCustomHeader = headerEl && headerEl.hasAttribute('data-custom-header');
  if (headerEl && !isCustomHeader) {
    // ★ 无论是否有内容，一律覆写为统一的默认 Header ★
    headerEl.innerHTML = `
      <div class="header-center">
        <h1><a href="start.html">Face's World</a></h1>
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

  // ===== 2. 动态注入侧栏 =====
    // ===== XSS 净化工具 =====
  // 白名单标签：只允许这几个，其余标签一律解包（保留文字，去掉标签）
  function sanitizeHtml(html) {
    // DOMParser 在独立的 document context 里解析，
    // 不像 innerHTML 会把 HTML 附着到当前 document 的解析器上。
    var parser = new DOMParser();
    var doc = parser.parseFromString('<div>' + html + '</div>', 'text/html');
    var root = doc.body.firstChild;
    if (!root) return '';

    var allowed = { SPAN: 1, B: 1, I: 1, EM: 1, STRONG: 1, DEL: 1 };

    // 收集所有白名单外的标签，解包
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

    // 清理白名单标签上的危险属性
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

  // 属性值转义（用于 href、class 等属性里的拼接）
  function escapeAttr(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ★ 挂到 window，让 search.html 等页面也能用 ★
  window.sanitizeHtml = sanitizeHtml;
  window.escapeAttr = escapeAttr;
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

  // ===== 3. 动态注入页脚 =====
  var footerEl = document.querySelector('.site-footer');
  if (footerEl && !footerEl.innerHTML.trim()) {
    footerEl.innerHTML = `
      <div class="footer-notice">
        <p>如本页无特殊声明，未经著作权人书面许可，任何单位或个人不得以任何方式使用本作品。</p>
      </div>
      <div>© Face's World维基</div>
    `;
  }
  
  // ===== 4. 动态注入弹窗 =====
  var modalHTML = `
    <div class="modal-overlay" id="modalOverlay">
      <div class="modal-box">
        <div class="modal-title">提示</div>
        <div class="modal-message" id="modalMessage">此内容不存在</div>
        <button class="modal-btn" id="modalBtn">确定</button>
      </div>
    </div>
  `;
  if (!document.getElementById('modalOverlay')) {
    document.body.insertAdjacentHTML('beforeend', modalHTML);
  }

  var overlay = document.getElementById('modalOverlay');
  if (overlay) {
    overlay.classList.remove('show');
    overlay.style.display = 'none';
  }

  // ===== DOM 引用 =====
  var html = document.documentElement;
  var sidebarToggle = document.getElementById('sidebarToggle');

  // ===== 5. 主题切换事件（仅普通主题页面） =====
  var sun = document.getElementById('themeSun');
  var moon = document.getElementById('themeMoon');
  var isSpecialTheme = currentTheme && currentTheme !== 'dark' && currentTheme !== 'light';

  if (!isSpecialTheme && sun && moon) {
    sun.addEventListener('click', function(e) {
      e.preventDefault();
      html.setAttribute('data-theme', 'light');
      localStorage.setItem('theme', 'light');
      sun.classList.add('active');
      moon.classList.remove('active');
    });
    moon.addEventListener('click', function(e) {
      e.preventDefault();
      html.setAttribute('data-theme', 'dark');
      localStorage.setItem('theme', 'dark');
      moon.classList.add('active');
      sun.classList.remove('active');
    });

    if (currentTheme === 'light') {
      sun.classList.add('active');
      moon.classList.remove('active');
    } else {
      moon.classList.add('active');
      sun.classList.remove('active');
    }
  }

  // ===== 6. 侧栏折叠事件 =====
  if (sidebarToggle) {
    sidebarToggle.addEventListener('click', function(e) {
      e.preventDefault();
      var isCollapsed = html.classList.toggle('sidebar-collapsed');
      localStorage.setItem('sidebarCollapsed', isCollapsed ? 'true' : 'false');
    });
  }

  // ===== 7. 移动端点击外部自动收起 =====
  document.addEventListener('click', function(e) {
    if (window.innerWidth <= 768 && sidebarEl && sidebarToggle) {
      var isCollapsed = html.classList.contains('sidebar-collapsed');
      if (!isCollapsed) {
        var target = e.target;
        if (!sidebarEl.contains(target) && target !== sidebarToggle && !sidebarToggle.contains(target)) {
          html.classList.add('sidebar-collapsed');
          localStorage.setItem('sidebarCollapsed', 'true');
        }
      }
    }
  });

  // ===== 8. 窗口大小变化时，移动端强制收起 =====
  var resizeTimer;
  window.addEventListener('resize', function() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function() {
      if (window.innerWidth <= 768) {
        if (!html.classList.contains('sidebar-collapsed')) {
          html.classList.add('sidebar-collapsed');
          localStorage.setItem('sidebarCollapsed', 'true');
        }
      }
    }, 200);
  });

  // ===== 9. 弹窗控制 =====
  window.showModal = function(message) {
    if (!overlay || !document.getElementById('modalMessage')) return;
    document.getElementById('modalMessage').textContent = message || '此内容不存在';
    overlay.classList.add('show');
    overlay.style.display = 'flex';
  };
  window.hideModal = function() {
    if (!overlay) return;
    overlay.classList.remove('show');
    overlay.style.display = 'none';
  };
  var modalBtn = document.getElementById('modalBtn');
  if (modalBtn) {
    modalBtn.addEventListener('click', window.hideModal);
  }
  if (overlay) {
    overlay.addEventListener('click', function(e) {
      if (e.target === overlay) window.hideModal();
    });
  }
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && overlay && overlay.classList.contains('show')) {
      window.hideModal();
    }
  });

  // ===== 9.5 标签页组件 =====
  (function initTabs() {
    var tabGroups = document.querySelectorAll('.wiki-tabs');
    if (!tabGroups.length) return;

    tabGroups.forEach(function(group) {
      var links = group.querySelectorAll('.wiki-tabs-nav a');
      var panes = group.querySelectorAll('.wiki-tab-pane');

      links.forEach(function(link) {
        link.addEventListener('click', function(e) {
          e.preventDefault();
          var targetKey = this.getAttribute('data-tab');
          if (!targetKey) return;

          // 更新导航按钮状态
          group.querySelectorAll('.wiki-tabs-nav li').forEach(function(li) {
            li.classList.remove('active');
          });
          this.parentNode.classList.add('active');

          // 切换内容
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
  })();
  // ===== 9.6 折叠块组件 =====
  (function initCollapsibles() {
    var blocks = document.querySelectorAll('.collapsible-block');
    if (!blocks.length) return;

    blocks.forEach(function(block) {
      var foldedLink = block.querySelector('.collapsible-block-folded a');
      var unfoldedLink = block.querySelector('.collapsible-block-unfolded-link a');
      var foldedDiv = block.querySelector('.collapsible-block-folded');
      var unfoldedDiv = block.querySelector('.collapsible-block-unfolded');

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
  })();
  // ===== 9.7 移动端提示 =====
  (function initMobileWarning() {
    var isMobile = window.matchMedia('(max-width: 768px)').matches;
    if (!isMobile) return;

    // ★ 本次会话已提示过则不再弹 ★
    // sessionStorage 在同一标签页内跨页面共享，关闭标签页后自动清空
    try {
      if (sessionStorage.getItem('mobileWarnShown') === '1') return;
      sessionStorage.setItem('mobileWarnShown', '1');
    } catch (e) {
      // 隐私模式等禁用 sessionStorage 时，降级为每次都弹
    }

    setTimeout(function() {
      var warnHTML = `
        <div class="modal-overlay show" id="mobileWarnOverlay">
          <div class="modal-box">
            <div class="modal-title">建议使用电脑访问</div>
            <div class="modal-message">
              部分内容在移动设备上可能显示异常。<br>
              <a href="javascript:;" id="mobileWarnNoPc" style="color:var(--text-link);border-bottom:1px dotted var(--border-dotted);text-decoration:none;">没有电脑？</a>
            </div>
            <div id="mobileWarnHint" style="display:none;margin-top:14px;padding-top:14px;border-top:1px solid var(--border-light);font-size:0.9rem;color:var(--text-muted);line-height:1.7;text-align:left;">
              可以使用浏览器自带的「访问电脑版」功能，并开启横屏浏览，以获得更接近电脑端的浏览体验。
            </div>
            <button class="modal-btn" id="mobileWarnOk">确定</button>
          </div>
        </div>
      `;
      document.body.insertAdjacentHTML('beforeend', warnHTML);

      var overlay = document.getElementById('mobileWarnOverlay');
      var hintEl = document.getElementById('mobileWarnHint');
      var noPcLink = document.getElementById('mobileWarnNoPc');

      // 「没有电脑？」：展开下方提示，并隐藏链接
      noPcLink.addEventListener('click', function(e) {
        e.preventDefault();
        hintEl.style.display = 'block';
        noPcLink.style.display = 'none';
      });

      // 「确定」：关闭弹窗
      document.getElementById('mobileWarnOk').addEventListener('click', function() {
        overlay.remove();
      });

      // 点蒙层也可关闭
      overlay.addEventListener('click', function(e) {
        if (e.target === overlay) overlay.remove();
      });
    }, 300);
  })();
  
  // ================================================================
  // ★ 10. 账号系统（全站通用：主站所有页面 + 沙盒站）
  // ================================================================
  (function initAccountSystem() {
    var header = document.querySelector('.site-header');
    if (!header) return;

    var currentUser = null;
    var authMode = 'login';

    function esc(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
        return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c];
      });
    }

    // 规范化路径：去掉前导斜杠、去掉 .html 后缀，用于匹配
    function normalizePath(p) {
      return String(p || '')
        .replace(/^\//, '')
        .replace(/\.html?$/i, '');
    }

    // ---- 注入账号区 DOM ----
    var accountArea = document.createElement('div');
    accountArea.className = 'account-area';
    accountArea.id = 'accountArea';
    header.appendChild(accountArea);

    // ---- 注入弹窗 DOM ----
    if (!document.getElementById('authModal')) {
      var modalHTML =
        '<div class="auth-modal" id="authModal" hidden>' +
          '<div class="auth-box">' +
            '<h3 id="authTitle">登录</h3>' +
            '<div class="auth-row"><input type="text" id="authUsername" placeholder="用户名" autocomplete="username"></div>' +
            '<div class="auth-row"><input type="password" id="authPassword" placeholder="密码" autocomplete="current-password"></div>' +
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

    // ---- 渲染账号区 ----
    function renderAccountArea() {
      if (currentUser) {
        var initial = (currentUser.username || '?').charAt(0).toUpperCase();
        var hue = 0;
        for (var i = 0; i < currentUser.username.length; i++) {
          hue = (hue * 31 + currentUser.username.charCodeAt(i)) % 360;
        }
        accountArea.innerHTML =
          '<a href="/users/' + encodeURIComponent(currentUser.username) + '" class="acc-user" style="text-decoration:none;color:inherit;">' +
            '<div class="acc-avatar" style="background:hsl(' + hue + ',55%,38%)">' + esc(initial) + '</div>' +
            '<span class="acc-name">' + esc(currentUser.username) + '</span>' +
          '</a>' +
          '<button type="button" class="acc-btn" id="accLogout">退出</button>';
        document.getElementById('accLogout').addEventListener('click', doLogout);
      } else {
        accountArea.innerHTML =
          '<button type="button" class="acc-btn" id="accLogin">登录</button>' +
          '<button type="button" class="acc-btn primary" id="accRegister">注册</button>';
        document.getElementById('accLogin').addEventListener('click', function() { openAuth('login'); });
        document.getElementById('accRegister').addEventListener('click', function() { openAuth('register'); });
      }
      window.dispatchEvent(new CustomEvent('authchange', { detail: { user: currentUser } }));
    }

    // ---- 弹窗控制 ----
    function openAuth(mode) {
      authMode = mode;
      authTitle.textContent = mode === 'login' ? '登录' : '注册';
      authSubmit.textContent = mode === 'login' ? '登录' : '注册';

      document.getElementById('authSwitch').innerHTML = mode === 'login'
        ? '还没有账号？<a id="authSwitchLink">去注册</a>'
        : '已有账号？<a id="authSwitchLink">去登录</a>';
      document.getElementById('authSwitchLink').addEventListener('click', function() {
        openAuth(mode === 'login' ? 'register' : 'login');
      });

      authError.textContent = '';
      authUser.value = '';
      authPass.value = '';
      authModal.hidden = false;
      authUser.focus();
    }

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
      if (!u || !p) { authError.textContent = '请填写用户名和密码'; return; }

      authSubmit.disabled = true;
      authSubmit.textContent = '提交中…';
      authError.textContent = '';

      apiPost('/api/' + authMode, { username: u, password: p })
        .then(function(res) {
          if (res.ok && res.data.user) {
            currentUser = res.data.user;
            renderAccountArea();
            closeAuth();
          } else {
            authError.textContent = (res.data && res.data.error) || '操作失败';
          }
        })
        .catch(function(e) {
          authError.textContent = '网络错误：' + e.message;
        })
        .finally(function() {
          authSubmit.disabled = false;
          authSubmit.textContent = authMode === 'login' ? '登录' : '注册';
        });
    });

    function doLogout() {
      apiPost('/api/logout', {})
        .then(function() { currentUser = null; renderAccountArea(); })
        .catch(function() { currentUser = null; renderAccountArea(); });
    }

    // ---- 对外暴露 ----
    window.openAuth = openAuth;
    window.getCurrentUser = function() { return currentUser; };

    // ---- 初始化 ----
    fetch('/api/me', { credentials: 'same-origin' })
      .then(function(r) { return r.json(); })
      .then(function(data) {
        currentUser = (data && data.user) || null;
        renderAccountArea();
      })
      .catch(function() {
        currentUser = null;
        renderAccountArea();
      });
  })();

  // ================================================================
  // ★ 11. 页面底部工具卡片
  // ================================================================
  (function initPageActions() {
    var pagePath = location.pathname;
    if (pagePath === '/' || pagePath === '') pagePath = '/start.html';

    function esc(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
        return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c];
      });
    }

  (function initPageActions() {
    var pagePath = location.pathname;
    if (pagePath === '/' || pagePath === '') pagePath = '/start.html';

    function esc(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
        return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c];
      });
    }

    // ★ 规范化路径：去掉前导斜杠、去掉 .html 后缀
    function normalizePath(p) {
      return String(p || '')
        .replace(/^\//, '')
        .replace(/\.html?$/i, '');
    }

    fetch('/pages.json')
      .then(function(r) { return r.json(); })
      .then(function(pages) {
        if (!Array.isArray(pages)) return;

        // 找到当前页面的记录（忽略 .html 后缀差异）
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

        var forumUrl = pagePath + '/forum';
        var authorUrl = '/users/' + encodeURIComponent(record.author || '');

        var html =
          '<div class="page-action-cards">' +
            '<button type="button" class="page-action-card" id="paEdit">' +
              '<div class="card-icon">✎</div>' +
              '<div class="card-title">编辑</div>' +
              '<div class="card-desc">创建副本并更新</div>' +
            '</button>' +
            '<a href="' + esc(forumUrl) + '" class="page-action-card">' +
              '<div class="card-icon">💬</div>' +
              '<div class="card-title">讨论</div>' +
              '<div class="card-desc">进入讨论区</div>' +
            '</a>' +
            '<a href="' + esc(authorUrl) + '" class="page-action-card">' +
              '<div class="card-icon">👤</div>' +
              '<div class="card-title">作者</div>' +
              '<div class="card-desc">' + esc(record.author || '未知') + '</div>' +
            '</a>' +
            '<button type="button" class="page-action-card" id="paSource">' +
              '<div class="card-icon">&lt;/&gt;</div>' +
              '<div class="card-title">展示源代码</div>' +
              '<div class="card-desc">查看完整 HTML</div>' +
            '</button>' +
          '</div>' +
          '<div class="page-source-block" id="paSourceBlock" hidden>' +
            '<div class="page-source-header">' +
              '<span>页面源代码 · ' + esc(pagePath) + '</span>' +
              '<button type="button" class="page-source-close" id="paSourceClose">✕</button>' +
            '</div>' +
            '<pre class="page-source-pre" id="paSourcePre">正在加载…</pre>' +
          '</div>';

        container.insertAdjacentHTML('beforeend', html);

        // ---------- 编辑按钮 ----------
        var editBtn = document.getElementById('paEdit');
        editBtn.addEventListener('click', function() {
          var cu = window.getCurrentUser && window.getCurrentUser();
          if (!cu) {
            if (window.openAuth) window.openAuth('login');
            return;
          }
          var isAuthor =
            (record.authorId != null && record.authorId === cu.id) ||
            (record.author === cu.username);
          if (!isAuthor) {
            alert('只有页面作者本人可以编辑此页面。');
            return;
          }

          editBtn.disabled = true;
          var descEl = editBtn.querySelector('.card-desc');
          var oldDesc = descEl.textContent;
          descEl.textContent = '创建中…';

          fetch('/api/edit-copy', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath })
          })
          .then(function(r) {
            return r.json().then(function(d) { return { ok: r.ok, data: d }; });
          })
          .then(function(res) {
            if (res.ok && res.data.success) {
              var ghEdit = 'https://github.com/A-weixiao/facesworld/edit/main/' + res.data.draftPath;
              var msg = '✅ 已创建编辑副本\n\n' +
                        '路径：' + res.data.draftPath + '\n\n' +
                        '副本不会在沙盒站显示。\n' +
                        '编辑完成后，把内容替换回 ' + pagePath + ' 并推送即可更新页面。';
              alert(msg);
              if (confirm('是否现在打开 GitHub 编辑页面？')) {
                window.open(ghEdit, '_blank');
              }
            } else {
              alert('❌ 创建失败：' + ((res.data && res.data.error) || '未知错误'));
            }
          })
          .catch(function(e) {
            alert('❌ 网络错误：' + e.message);
          })
          .finally(function() {
            editBtn.disabled = false;
            descEl.textContent = oldDesc;
          });
        });

        // ---------- 源代码按钮 ----------
        var sourceBtn   = document.getElementById('paSource');
        var sourceBlock = document.getElementById('paSourceBlock');
        var sourcePre   = document.getElementById('paSourcePre');
        var sourceClose = document.getElementById('paSourceClose');
        var sourceLoaded = false;

        sourceBtn.addEventListener('click', function() {
          if (!sourceBlock.hidden) {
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
      })
      .catch(function(e) {
        console.error('[initPageActions] 失败:', e);
      });
  })();


  // ================================================================
  // ★ 10. SPA 模块（仅 start.html 生效）
  // 提前退出：无 .main-nav 直接返回，避免其他页面无谓开销
  // ================================================================
  var mainNav = document.querySelector('.main-nav');
  if (!mainNav) return;  // ★ 提前退出 ★

  (function initSPA() {
    var pages = {
      explore: document.getElementById('page-explore'),
      world: document.getElementById('page-world'),
      entities: document.getElementById('page-entities'),
      story: document.getElementById('page-story'),
      archives: document.getElementById('page-archives')
    };
    var links = mainNav.querySelectorAll('a');
    var valid = ['explore', 'world', 'entities', 'story', 'archives'];

    function switchPage(id) {
      if (valid.includes(id) && pages[id]) {
        Object.values(pages).forEach(function(p) { if (p) p.classList.remove('active'); });
        pages[id].classList.add('active');
        links.forEach(function(l) {
          l.classList.remove('active');
          if (l.dataset.page === id) l.classList.add('active');
        });
        history.pushState(null, '', id === 'explore' ? '#' : '#' + id);
        return;
      }
      if (window.showModal) window.showModal('此内容不存在');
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

  var randomCard = document.getElementById('randomCard');
  if (randomCard) {
    var l1 = document.getElementById('randomCard1');
    var l2 = document.getElementById('randomCard2');

    // ★ 动画状态：使用 requestAnimationFrame，切到后台自动停止 ★
    var rafId = null;
    var lastUpdate = 0;
    var ANIM_INTERVAL = 100; // 毫秒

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
        // 后台标签页或卡片已被隐藏时，停止并退出循环
        if (document.hidden || randomCard.style.display === 'none') {
          rafId = null;
          return;
        }
        // 按固定间隔刷新（requestAnimationFrame 通常 60fps，这里节流到 100ms）
        if (now - lastUpdate >= ANIM_INTERVAL) {
          l1.textContent = randStr();
          l2.textContent = randStr();
          lastUpdate = now;
        }
        rafId = requestAnimationFrame(tick);
      }

      function startAnim() {
        if (rafId !== null) return; // 已在运行
        lastUpdate = performance.now();
        rafId = requestAnimationFrame(tick);
      }

      // 首帧文字
      l1.textContent = randStr();
      l2.textContent = randStr();

      // 页面可见性变化时启停动画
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
      stopAnim(); // ★ 卡片隐藏后立即停止动画 ★
      if (window.showModal) window.showModal('此内容不存在');
    });
  }

    function loadNew() {
      fetch('pages.json')
        .then(function(r) { return r.json(); })
        .then(function(data) {
          var cats = [
            { id: 'new-region-list', filter: function(p) { return p.tags.includes('区域') && !p.tags.includes('管理') && !p.tags.includes('功能') && !p.tags.includes('总览'); } },
            { id: 'new-entity-list', filter: function(p) { return p.tags.includes('生物') && !p.tags.includes('管理') && !p.tags.includes('功能') && !p.tags.includes('总览'); } },
            { id: 'new-story-list', filter: function(p) { return p.tags.includes('故事') && !p.tags.includes('管理') && !p.tags.includes('功能') && !p.tags.includes('总览'); } },
            { id: 'new-other-list', filter: function(p) { return !['区域', '生物', '故事', '管理', '功能', '总览'].some(function(t) { return p.tags.includes(t); }); } }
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
        .catch(function() {});
    }
    loadNew();

    document.querySelectorAll('.featured-item').forEach(function(item) {
      var content = item.querySelector('.featured-content');
      var placeholder = item.querySelector('.placeholder-empty');
      var title = item.querySelector('.featured-title');
      var excerpt = item.querySelector('.featured-excerpt');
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

})();