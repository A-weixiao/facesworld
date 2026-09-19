/* ==============================================================
   common.js — Face's World 维基公共脚本
   ============================================================== */

(function() {
  'use strict';

  // ★ 全局命名空间（theme-init.js 可能已经创建了）
  window.fw = window.fw || {};

  var currentTheme = document.documentElement.getAttribute('data-theme');

  // ===== 1. 动态注入 Header =====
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

  // ===== 2. XSS 净化工具 =====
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

  // 顶层 esc（供整个文件内部使用 + 暴露给外部脚本）
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
      return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c];
    });
  }

  window.fw.sanitizeHtml = sanitizeHtml;
  window.fw.escapeAttr = escapeAttr;
  window.fw.esc = esc;

  // ===== 侧栏 =====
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

  // ===== 3. 页脚 =====
  var footerEl = document.querySelector('.site-footer');
  if (footerEl && !footerEl.innerHTML.trim()) {
    footerEl.innerHTML = `
      <div class="footer-notice">
        <p>未经著作权人书面许可，任何单位或个人不得以任何方式使用本作品。</p>
      </div>
      <div>© Face's World维基</div>
    `;
  }

  // ===== 4. 弹窗 =====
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

  var html = document.documentElement;
  var sidebarToggle = document.getElementById('sidebarToggle');

  // ===== 5. 主题切换（事件委托） =====
  var isSpecialTheme = currentTheme && currentTheme !== 'dark' && currentTheme !== 'light';

  function updateThemeSwitchUI() {
    var current = html.getAttribute('data-theme');
    document.querySelectorAll('.theme-switch .option').forEach(function(opt) {
      opt.classList.toggle('active', opt.getAttribute('data-theme') === current);
    });
  }

  if (!isSpecialTheme) {
    var themeTransitionTimer = null;

    document.addEventListener('click', function(e) {
      var opt = e.target.closest && e.target.closest('.theme-switch .option');
      if (!opt) return;
      var theme = opt.getAttribute('data-theme');
      if (theme !== 'light' && theme !== 'dark') return;
      e.preventDefault();

      var current = html.getAttribute('data-theme');
      if (current === theme) return;  // 同主题重复点击，不折腾

      // ★ 加临时类：切换期间让全站元素都带过渡
      html.classList.add('theme-transitioning');

      html.setAttribute('data-theme', theme);
      localStorage.setItem('theme', theme);
      updateThemeSwitchUI();

      // ★ 过渡结束后移除，恢复元素自身的 transition（如侧栏 transform 动画）
      clearTimeout(themeTransitionTimer);
      themeTransitionTimer = setTimeout(function() {
        html.classList.remove('theme-transitioning');
      }, 400);
    });

    // 首次同步一次 UI
    setTimeout(updateThemeSwitchUI, 0);
  }

  // ===== 6. 侧栏折叠 =====
  if (sidebarToggle) {
    sidebarToggle.addEventListener('click', function(e) {
      e.preventDefault();
      var isCollapsed = html.classList.toggle('sidebar-collapsed');
      localStorage.setItem('sidebarCollapsed', isCollapsed ? 'true' : 'false');
    });
  }

  // ===== 7. 移动端点击外部自动收起 =====
  document.addEventListener('click', function(e) {
    var isNarrow = window.fw.isNarrowViewport ? window.fw.isNarrowViewport() : false;
    if (isNarrow && sidebarEl && sidebarToggle) {
      var isCollapsed = html.classList.contains('sidebar-collapsed');
      if (!isCollapsed) {
        var target = e.target;
        if (!sidebarEl.contains(target) && target !== sidebarToggle && !sidebarToggle.contains(target)) {
          html.classList.add('sidebar-collapsed');
          // 移动端收起是临时行为，不写 localStorage
        }
      }
    }
  });

  // ===== 8. 窗口大小变化：跨"宽/窄"边界时切换侧栏状态 =====
  var resizeTimer;
  var wasNarrow = window.fw.isNarrowViewport ? window.fw.isNarrowViewport() : false;

  window.addEventListener('resize', function() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function() {
      var isNarrow = window.fw.isNarrowViewport ? window.fw.isNarrowViewport() : false;

      // 同一"宽/窄"类别内 resize，不动侧栏
      if (isNarrow === wasNarrow) return;
      wasNarrow = isNarrow;

      if (isNarrow) {
        // 变窄：临时收起，不写 localStorage（保留用户偏好）
        html.classList.add('sidebar-collapsed');
      } else {
        // 变宽：恢复用户偏好
        var sc = localStorage.getItem('sidebarCollapsed');
        if (sc === 'false') {
          html.classList.remove('sidebar-collapsed');
        } else {
          html.classList.add('sidebar-collapsed');
        }
      }
    }, 200);
  });

  // ===== 9. 弹窗控制 =====
  window.fw.showModal = function(message) {
    if (!overlay || !document.getElementById('modalMessage')) return;
    document.getElementById('modalMessage').textContent = message || '此内容不存在';
    overlay.classList.add('show');
    overlay.style.display = 'flex';
  };
  window.fw.hideModal = function() {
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
      if (e.target === overlay) window.fw.hideModal();
    });
  }
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && overlay && overlay.classList.contains('show')) {
      window.fw.hideModal();
    }
  });

  // ===== 9.5 标签页 =====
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

          group.querySelectorAll('.wiki-tabs-nav li').forEach(function(li) {
            li.classList.remove('active');
          });
          this.parentNode.classList.add('active');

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

  // ===== 9.6 折叠块 =====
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
    // 提示只在真正的窄屏弹，横屏访问电脑版时不弹
    var isReallyMobile = window.matchMedia('(max-width: 768px)').matches;
    if (!isReallyMobile) return;

    try {
      if (sessionStorage.getItem('mobileWarnShown') === '1') return;
      sessionStorage.setItem('mobileWarnShown', '1');
    } catch (e) {}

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

      var mOverlay = document.getElementById('mobileWarnOverlay');
      var hintEl = document.getElementById('mobileWarnHint');
      var noPcLink = document.getElementById('mobileWarnNoPc');

      noPcLink.addEventListener('click', function(e) {
        e.preventDefault();
        hintEl.style.display = 'block';
        noPcLink.style.display = 'none';
      });

      document.getElementById('mobileWarnOk').addEventListener('click', function() {
        mOverlay.remove();
      });

      mOverlay.addEventListener('click', function(e) {
        if (e.target === mOverlay) mOverlay.remove();
      });
    }, 300);
  })();

  // ================================================================
  // ★ 10. 账号系统
  // ================================================================
  (function initAccountSystem() {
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
        // 不再显示退出按钮，退出功能在个人页面的“设置”里
      } else {
        accountArea.innerHTML =
          '<button type="button" class="acc-btn primary" id="accLogin">登录</button>';
        document.getElementById('accLogin').addEventListener('click', function() { openAuth('login'); });
      }
      window.dispatchEvent(new CustomEvent('authchange', { detail: { user: currentUser } }));
    }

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

    window.fw.openAuth = openAuth;
    window.fw.getCurrentUser = function() { return currentUser; };

    // ---- 全局状态 ----
    window.fw.roles = {
      activeUserIds: [], activeUsernames: [], avatars: {},
      owners: [], admins: [], formerOwners: []
    };
    window.fw.rolesLoaded = false;
    window.fw.rolesLoadFailed = false;

    // ---- 一次拉取用户信息 + 角色信息 ----
    window.fw.rolesReady = fetch('/api/bootstrap', { credentials: 'same-origin' })
      .then(function(r) { return r.json(); })
      .then(function(data) {
        // 用户
        currentUser = (data && data.user) || null;
        renderAccountArea();

        // 角色
        var r = (data && data.roles) || {};
        window.fw.roles = {
          activeUserIds: r.activeUserIds || [],
          activeUsernames: r.activeUsernames || [],
          avatars: r.avatars || {},
          owners: r.owners || [],
          admins: r.admins || [],
          formerOwners: r.formerOwners || []
        };
        window.fw.rolesLoaded = true;
      })
      .catch(function() {
        currentUser = null;
        renderAccountArea();
        window.fw.rolesLoaded = true;
        window.fw.rolesLoadFailed = true;
      });

    // 判断一条页面/草稿记录的作者是否还存在
    // 优先用 authorId 判断；没有 authorId 的老记录退回用 username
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

    // ================================================================
    // 全局头像 HTML 生成器
    //   有自定义头像 → <img>
    //   没有 → 首字母色块
    //   已注销 → ×号 + 灰色
    // 参数：
    //   name     — 用户名
    //   cssClass — 头像元素的 class（如 "page-author-avatar" / "acc-avatar"）
    //   isDeleted— 是否已注销（可选，外部判断传进来）
    // 返回：可插入的 HTML 字符串
    // ================================================================
    window.fw.renderAvatar = function(name, cssClass, isDeleted) {
      var r = window.fw.roles || { avatars: {} };
      var avatarUrl = r.avatars && r.avatars[name];

      if (isDeleted) {
        return '<div class="' + cssClass + ' is-deleted" style="background:#333;color:#666;">×</div>';
      }

      if (avatarUrl) {
        return '<img class="' + cssClass + '" src="' + esc(avatarUrl) + '" alt="">';
      }

      var initial = (name || '?').charAt(0).toUpperCase();
      var hue = 0;
      for (var i = 0; i < name.length; i++) {
        hue = (hue * 31 + name.charCodeAt(i)) % 360;
      }
      return '<div class="' + cssClass + '" style="background:hsl(' + hue + ',55%,38%)">' + esc(initial) + '</div>';
    };

    // ---- 全局：把用户名转成带标签的 HTML ----
    window.fw.displayName = function(name) {
      if (!name) return '';
      var r = window.fw.roles || { owners: [], admins: [], formerOwners: [] };
      var tag = '';
      if (r.owners.indexOf(name) !== -1) {
        tag = '<span class="role-tag owner">站长</span>';
      } else if (r.formerOwners.indexOf(name) !== -1) {
        tag = '<span class="role-tag former-owner">旧站长</span>';
      } else if (r.admins.indexOf(name) !== -1) {
        tag = '<span class="role-tag admin">管理员</span>';
      }
      return esc(name) + tag;
    };
  })();

  // ================================================================
  // ★ 11. 页面底部工具卡片
  // ================================================================
  (function initPageActions() {
    var pagePath = location.pathname;
    if (pagePath === '/' || pagePath === '') pagePath = '/start.html';
    // ★ 统一补 .html 后缀，防止 /start 这类无后缀路径传给 API 被拒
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

        var forumUrl = pagePath + '/forum';
        var authorUrl = '/users/' + encodeURIComponent(record.author || '');

        var html =
          '<div class="page-action-cards">' +
            '<button type="button" class="page-action-card" id="paEdit">编辑</button>' +
            '<a href="' + esc(forumUrl) + '" class="page-action-card">讨论</a>' +
            '<button type="button" class="page-action-card" id="paAuthor">作者</button>' +
            '<button type="button" class="page-action-card" id="paSource">展示源代码</button>' +
          '</div>' +
          '<div class="page-edit-panel" id="paEditPanel" hidden>' +
            '<button type="button" class="page-edit-action" id="paEditInSandbox">在沙盒站内编辑</button>' +
            '<button type="button" class="page-edit-action" id="paAdminOptions">管理员选项</button>' +
            '<button type="button" class="page-edit-action danger" id="paAuthorArchive">移至旧页面</button>' +
          '</div>' +
          '<div class="page-admin-panel" id="paAdminPanel" hidden>' +
            '<button type="button" class="page-admin-action" id="paMoveToTrimmed">移至保留页面</button>' +
            '<button type="button" class="page-admin-action" id="paMoveToOld">移至旧页面</button>' +
            '<button type="button" class="page-admin-action danger" id="paDeleteForever">删除页面</button>' +
            '<button type="button" class="page-admin-action" id="paAllowMove">允许移动</button>' +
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
                '<input type="text" id="paCoauthorInput" placeholder="输入用户名" autocomplete="off">' +
              '</div>' +
              '<div class="auth-error" id="paCoauthorError"></div>' +
              '<div class="auth-actions">' +
                '<button type="button" class="acc-btn" id="paCoauthorCancel">取消</button>' +
                '<button type="button" class="acc-btn primary" id="paCoauthorSubmit">添加</button>' +
              '</div>' +
            '</div>' +
          '</div>';

        container.insertAdjacentHTML('beforeend', html);
        // ★ 关闭所有可展开块（用于互斥）
        function closeAllBlocks(exceptId) {
          ['paEditPanel', 'paAuthorBlock', 'paSourceBlock'].forEach(function(id) {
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
              authors.push({ name: record.author, primary: true });
            }
            if (Array.isArray(record.coAuthors)) {
              record.coAuthors.forEach(function(ca) {
                if (ca && ca !== record.author) {
                  authors.push({ name: ca, primary: false });
                }
              });
            }

            // ★ 空状态：作者信息缺失时也要给用户反馈，而不是留白
            if (!authors.length) {
              authorBlock.innerHTML =
                '<div class="page-author-header">本页作者</div>' +
                '<div class="page-author-empty">加载失败</div>';
              return;
            }

            var cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
            var isAuthor = cu && (
              (record.authorId != null && record.authorId === cu.id) ||
              record.author === cu.username
            );

            var rolesLoadFailed = window.fw.rolesLoadFailed === true;

            var html = '<div class="page-author-header">本页作者</div><div class="page-author-list">';

            authors.forEach(function(a) {
              var isDeleted = false;

              // ★ 角色数据没准备好时，先默认"活着"，不要误标 de-registered
              if (!rolesLoadFailed && window.fw.rolesLoaded) {
                var isAlive;
                if (a.primary) {
                  isAlive = window.fw.authorIsAlive({
                    authorId: record.authorId,
                    author: a.name
                  });
                } else {
                  var rr = window.fw.roles || { activeUsernames: [] };
                  isAlive = rr.activeUsernames.indexOf(a.name) !== -1;
                }
                isDeleted = !isAlive;
              }

              // ★ 名字：优先用 displayName（带站长标签），失败则退回 esc
              var nameHtml;
              if (isDeleted) {
                nameHtml = 'de-registered';
              } else if (typeof window.fw.displayName === 'function') {
                try {
                  nameHtml = window.fw.displayName(a.name);
                } catch (e) {
                  nameHtml = esc(a.name);
                }
              } else {
                nameHtml = esc(a.name);
              }

              var avatarHtml = (typeof window.fw.renderAvatar === 'function')
                ? window.fw.renderAvatar(a.name, 'page-author-avatar', isDeleted)
                : '<div class="page-author-avatar">' + esc((a.name || '?').charAt(0).toUpperCase()) + '</div>';

              html +=
                '<a class="page-author-item' + (isDeleted ? ' is-deleted' : '') + '" href="/users/' + encodeURIComponent(a.name) + '">' +
                  avatarHtml +
                  '<span class="page-author-name' + (isDeleted ? ' deleted-user' : '') + '">' + nameHtml + '</span>' +
                  '<span class="page-author-badge ' + (a.primary ? 'primary' : 'co') + '">' +
                    (a.primary ? '原作者' : '共同创作者') +
                  '</span>' +
                '</a>';

              if (a.primary && isAuthor && !isDeleted) {
                html += '<button type="button" class="page-author-add" id="paAddCoauthor" title="添加共同创作者">+</button>';
              }
            });

            html += '</div>';
            authorBlock.innerHTML = html;

            var addBtn = document.getElementById('paAddCoauthor');
            if (addBtn) {
              addBtn.addEventListener('click', function(e) {
                e.preventDefault();
                openCoauthorModal();
              });
            }
          } catch (err) {
            // ★ 把错误暴露出来，不再静默吞掉
            console.error('[renderAuthorBlock] 渲染失败:', err);
            authorBlock.innerHTML =
              '<div class="page-author-header">本页作者</div>' +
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

          // ★ 先立即渲染一次（不依赖角色数据），保证框里一定有内容
          renderAuthorBlock();

          // ★ 角色数据到了再重绘一次，补上站长标签 / de-registered 状态
          if (window.fw.rolesReady && !window.fw.rolesLoaded) {
            window.fw.rolesReady.then(function() {
              if (!authorBlock.hidden) renderAuthorBlock();
            }).catch(function() {});
          }
        });

        // ---------- 添加共同创作者弹窗 ----------
        var coauthorModal  = document.getElementById('paCoauthorModal');
        var coauthorInput  = document.getElementById('paCoauthorInput');
        var coauthorError  = document.getElementById('paCoauthorError');
        var coauthorCancel = document.getElementById('paCoauthorCancel');
        var coauthorSubmit = document.getElementById('paCoauthorSubmit');

        function openCoauthorModal() {
          coauthorInput.value = '';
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
          var name = coauthorInput.value.trim();
          if (!name) { coauthorError.textContent = '请输入用户名'; return; }

          coauthorSubmit.disabled = true;
          coauthorSubmit.textContent = '添加中…';
          coauthorError.textContent = '';

          fetch('/api/add-coauthor', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath, username: name })
          })
          .then(function(r) {
            return r.json().then(function(d) { return { ok: r.ok, data: d }; });
          })
          .then(function(res) {
            if (res.ok) {
              if (!Array.isArray(record.coAuthors)) record.coAuthors = [];
              if (record.coAuthors.indexOf(name) === -1) record.coAuthors.push(name);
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

        // ---------- 编辑按钮：展开/收起编辑面板 ----------
        var editBtn = document.getElementById('paEdit');
        var editPanel = document.getElementById('paEditPanel');

        editBtn.addEventListener('click', function() {
          var cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
          if (!cu) {
            if (window.fw.openAuth) window.fw.openAuth('login');
            return;
          }
          var isAuthor =
            (record.authorId != null && record.authorId === cu.id) ||
            (record.author === cu.username);
          var isOwner = cu.is_owner === true;
          if (!isAuthor && !isOwner) {
            alert('只有页面作者本人或站长可以编辑此页面。');
            return;
          }
          var willOpen = editPanel.hidden;
          closeAllBlocks('paEditPanel');
          editPanel.hidden = !willOpen;
        });

        // ---------- 在沙盒站内编辑：创建副本 + 跳转 ----------
        var editInSandboxBtn = document.getElementById('paEditInSandbox');

        editInSandboxBtn.addEventListener('click', function() {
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
          .then(function(res) {
            if (res.ok && res.data.success) {
              var editUrl = '/sandbox?edit=' + encodeURIComponent(res.data.draftPath);
              location.href = editUrl;
            } else {
              alert('❌ 创建副本失败：' + ((res.data && res.data.error) || '未知错误'));
              editInSandboxBtn.disabled = false;
              editInSandboxBtn.textContent = oldText;
            }
          })
          .catch(function(e) {
            alert('❌ 网络错误：' + e.message);
            editInSandboxBtn.disabled = false;
            editInSandboxBtn.textContent = oldText;
          });
        });

        // ---------- 移至旧页面：双重确认 ----------
        // ---------- 原作者：移至旧页面 ----------
        var authorArchiveBtn = document.getElementById('paAuthorArchive');

        authorArchiveBtn.addEventListener('click', function() {
          var cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
          if (!cu) { if (window.fw.openAuth) window.fw.openAuth('login'); return; }
          var isAuthor =
            (record.authorId != null && record.authorId === cu.id) ||
            (record.author === cu.username);
          var isOwner = cu.is_owner === true;
          if (!isAuthor && !isOwner) {
            alert('只有页面作者本人或站长可以操作。');
            return;
          }

          if (!confirm('⚠️ 移至旧页面\n\n页面：' + pagePath + '\n\n确定继续？')) return;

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
          .then(function(res) {
            if (res.ok && res.data.success) {
              alert('✅ 已移至旧页面：' + res.data.to + '\n\n2 秒后返回主页。');
              setTimeout(function() { location.href = '/start.html'; }, 2000);
            } else {
              alert('❌ 失败：' + ((res.data && res.data.error) || '未知错误'));
              authorArchiveBtn.disabled = false;
              authorArchiveBtn.textContent = oldText;
            }
          })
          .catch(function(e) {
            alert('❌ 网络错误：' + e.message);
            authorArchiveBtn.disabled = false;
            authorArchiveBtn.textContent = oldText;
          });
        });

        // ---------- 管理员选项：展开/收起 ----------
        var adminOptionsBtn = document.getElementById('paAdminOptions');
        var adminPanel = document.getElementById('paAdminPanel');

        function refreshAdminPanel() {
          var cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
          if (!cu) return;

          var isOwner = cu.is_owner === true;
          var isAdmin = cu.is_admin === true;
          var isAuthor =
            (record.authorId != null && record.authorId === cu.id) ||
            (record.author === cu.username);

          // 默认全部隐藏
          document.getElementById('paMoveToTrimmed').hidden = !(isOwner || isAdmin);
          document.getElementById('paMoveToOld').hidden = !(isOwner || isAdmin);
          document.getElementById('paDeleteForever').hidden = !isOwner;

          // "允许移动"按钮：只有站长看自己的页面时显示，且尚未授权
          var allowMoveBtn = document.getElementById('paAllowMove');
          if (isOwner && isAuthor && !record.allowMoveByAdmin) {
            allowMoveBtn.hidden = false;
          } else {
            allowMoveBtn.hidden = true;
          }
        }

        adminOptionsBtn.addEventListener('click', function() {
          var cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
          if (!cu) { if (window.fw.openAuth) window.fw.openAuth('login'); return; }

          var isOwner = cu.is_owner === true;
          var isAdmin = cu.is_admin === true;
          if (!isOwner && !isAdmin) {
            alert('只有管理员或站长可以使用管理员选项。');
            return;
          }

          adminPanel.hidden = !adminPanel.hidden;
          if (!adminPanel.hidden) refreshAdminPanel();
        });

        // ---------- 管理员：移至保留页面 / 移至旧页面（投票制） ----------
        function doMove(target) {
          var cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
          if (!cu) return;

          var label = target === 'trimmed' ? '保留页面' : '旧页面';

          if (!confirm('⚠️ 移至' + label + '\n\n页面：' + pagePath + '\n\n' +
                       '管理员操作需要 2 位管理员同意才能执行。\n' +
                       '\n\n确定继续？')) return;

          fetch('/api/move-page', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath, target: target })
          })
          .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
          .then(function(res) {
            if (res.ok && res.data.success) {
              alert('✅ 已移至' + label + '：' + res.data.to + '\n\n2 秒后返回主页。');
              setTimeout(function() { location.href = '/start.html'; }, 2000);
            } else if (res.ok && res.data.voted) {
              alert('📝 ' + res.data.message + '\n\n当前同意：' + res.data.currentVotes.join('、'));
            } else {
              alert('❌ 失败：' + ((res.data && res.data.error) || '未知错误'));
            }
          })
          .catch(function(e) { alert('❌ 网络错误：' + e.message); });
        }

        document.getElementById('paMoveToTrimmed').addEventListener('click', function() { doMove('trimmed'); });
        document.getElementById('paMoveToOld').addEventListener('click', function() { doMove('old'); });

        // ---------- 站长：删除页面 ----------
        document.getElementById('paDeleteForever').addEventListener('click', function() {
          if (!confirm(
            '⚠️ 删除页面\n\n' +
            '页面：' + pagePath + '\n\n' +
            '此操作不可撤销，HTML 文件和 pages.json 记录都会被永久删除。\n\n' +
            '确定继续？'
          )) return;

          if (!confirm('⚠️ 最终确认\n\n真的要删除这个页面吗？')) return;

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
          .then(function(res) {
            if (res.ok && res.data.success) {
              alert('✅ 页面已删除。\n\n2 秒后返回主页。');
              setTimeout(function() { location.href = '/start.html'; }, 2000);
            } else {
              alert('❌ 删除失败：' + ((res.data && res.data.error) || '未知错误'));
              btn.disabled = false;
              btn.textContent = '删除页面';
            }
          })
          .catch(function(e) {
            alert('❌ 网络错误：' + e.message);
            btn.disabled = false;
            btn.textContent = '删除页面';
          });
        });

        // ---------- 站长：允许移动 ----------
        document.getElementById('paAllowMove').addEventListener('click', function() {
          if (!confirm('确定允许管理员移动这个页面？\n\n授权后管理员凑够 2 票即可移动。')) return;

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
          .then(function(res) {
            if (res.ok) {
              alert('✅ 已授权。管理员现在可以移动此页面。');
              record.allowMoveByAdmin = true;
              refreshAdminPanel();
            } else {
              alert('❌ 失败：' + ((res.data && res.data.error) || '未知错误'));
              btn.disabled = false;
              btn.textContent = '允许移动';
            }
          })
          .catch(function(e) {
            alert('❌ 网络错误：' + e.message);
            btn.disabled = false;
            btn.textContent = '允许移动';
          });
        });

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
      })
      .catch(function(e) {
        console.error('[initPageActions] 失败:', e);
      });
  })();

  // ================================================================
  // ★ 12. SPA 模块（仅 start.html 生效）
  // ================================================================
  var mainNav = document.querySelector('.main-nav');
  if (!mainNav) return;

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

    function loadNew() {
      fetch('pages.json')
        .then(function(r) { return r.json(); })
        .then(function(data) {
          var cats = [
            { id: 'new-region-list', filter: function(p) { return p.tags.indexOf('区域') !== -1 && p.tags.indexOf('管理') === -1 && p.tags.indexOf('功能') === -1 && p.tags.indexOf('总览') === -1; } },
            { id: 'new-entity-list', filter: function(p) { return p.tags.indexOf('生物') !== -1 && p.tags.indexOf('管理') === -1 && p.tags.indexOf('功能') === -1 && p.tags.indexOf('总览') === -1; } },
            { id: 'new-story-list', filter: function(p) { return p.tags.indexOf('故事') !== -1 && p.tags.indexOf('管理') === -1 && p.tags.indexOf('功能') === -1 && p.tags.indexOf('总览') === -1; } },
            { id: 'new-other-list', filter: function(p) { return !['区域', '生物', '故事', '管理', '功能', '总览'].some(function(t) { return p.tags.indexOf(t) !== -1; }); } }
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