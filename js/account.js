/* ==============================================================
   account.js — 账号系统 + 角色缓存

   ⚠️ 提供：
     · window.fw.getCurrentUser / openAuth
     · window.fw.roles / rolesLoaded / rolesLoadFailed / rolesReady
     · window.fw.authorIsAlive / renderAvatar / displayName

   ⚠️ 依赖：
     · window.fw.esc（来自 core.js）
     · /api/bootstrap 与 /api/roles（并行拉取）

   ⚠️ 副作用：在 .site-header 内注入 .account-area，并注册 window authchange 事件。
   ============================================================== */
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
    activeUserIds: [], activeUsernames: [], usernamesById: {}, avatars: {},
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
          usernamesById:   r.usernamesById || {},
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

  //  获取当前用户名（纯文本）—— 用于拼链接
  //    有 id 且能查到 → 返回当前名
  //    否则 → 返回 fallback（快照名）
  window.fw.liveUsername = function(userId, fallbackName) {
    if (userId == null) return fallbackName || '';
    var r = window.fw.roles || {};
    var m = r.usernamesById || {};
    return m[userId] || fallbackName || '';
  };

  //  按 userId 渲染显示名 —— 用户名从 roles.usernamesById 实时查询
  //  这是"改名无需同步历史数据"的基础设施
  //    有 id：查当前名 + 角色标签
  //    id 查不到：视为已注销，用 fallbackName 快照 + de-registered 样式
  //    没 id：退回用 fallbackName（老数据）
  window.fw.displayNameById = function(userId, fallbackName) {
    if (userId == null) {
      //  无 id → 直接用快照名（不做 de-registered 判断）
      return fallbackName ? esc(fallbackName) : '';
    }

    var r = window.fw.roles || {};
    var usernamesById = r.usernamesById || {};
    var username = usernamesById[userId];

    if (!username) {
      //  有 id 但查不到名字 → 用户已注销
      var displayFallback = fallbackName || 'de-registered';
      return '<span class="deleted-user">' + esc(displayFallback) + '</span>';
    }

    //  用当前用户名 + 角色标签
    return window.fw.displayName(username, userId);
  };
})();