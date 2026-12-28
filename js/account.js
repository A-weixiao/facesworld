// 账号系统与全站角色缓存
// 依赖 core.js，向 .site-header 注入账号区并广播 authchange 事件
// 导出 fw.getCurrentUser / openAuth / roles / rolesReady / authorIsAlive /
//      renderAvatar / displayName / liveUsername / displayNameById

(function M8_account() {
  'use strict';

  const esc = window.fw.esc;

  const header = document.querySelector('.site-header');
  function getAuthPageMode() {
    if (!document.body.classList.contains('auth-page')) return '';
    return new URLSearchParams(location.search).get('mode') === 'register' ? 'register' : 'login';
  }
  function isAuthPage() {
    const mode = getAuthPageMode();
    return mode === 'login' || mode === 'register';
  }

  function getAuthReturnTo() {
    const target = new URLSearchParams(location.search).get('return');
    if (!target) return '/';
    try {
      const url = new URL(target, location.origin);
      return url.origin === location.origin ? url.pathname + url.search + url.hash : '/';
    } catch (e) {
      return '/';
    }
  }

  function authPageUrl(mode, returnTo) {
    const url = new URL('/login.html', location.origin);
    url.searchParams.set('return', returnTo || '/');
    if (mode === 'register') url.searchParams.set('mode', 'register');
    else if (mode === 'email-login') url.searchParams.set('mode', 'email-login');
    return url.pathname + url.search;
  }

  function authReturnTo() {
    return isAuthPage() ? getAuthReturnTo() : '/';
  }

  function navigateWithinSite(url) {
    if (window.fw.navigation && typeof window.fw.navigation.navigate === 'function') {
      window.fw.navigation.navigate(new URL(url, location.href).href, { mode: 'push' });
    } else {
      location.assign(url);
    }
  }

  let currentUser = null;
  let authMode = 'login';

  const accountArea = document.createElement('div');
  accountArea.className = 'account-area';
  accountArea.id = 'accountArea';

  // 仅在 .site-header 存在时挂载账号区 UI。不提前 return，
  // 后续的数据拉取仍需执行。
  if (header) {
    header.appendChild(accountArea);
  }

  if (!document.getElementById('authModal')) {
    const modalHTML = `
      <div class="auth-page-form" id="authModal" hidden>
        <div class="auth-box">
          <h2 id="authTitle">登录</h2>
          <a class="acc-btn auth-github-button" id="authGithubButton" href="/api/oauth/github/start">
            <svg class="auth-github-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24">
              <path fill="currentColor" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/>
            </svg>
            <span id="authGithubLabel">使用 GitHub 登录</span>
          </a>
          <div class="auth-provider-divider" aria-hidden="true"><span>或使用本站账号</span></div>
          <div class="auth-row auth-field">
            <input type="text" id="authUsername" placeholder="用户名" autocomplete="username">
            <label class="auth-float-label" for="authUsername">用户名</label>
            <div class="auth-field-hint" id="authUsernameHint" hidden>3-20 位，只能包含字母、数字、下划线</div>
          </div>
          
          <div class="auth-row auth-field">
            <input type="email" id="authEmail" placeholder="邮箱" autocomplete="email">
            <label class="auth-float-label" for="authEmail">邮箱</label>
          </div>

          <div class="auth-row auth-code-row auth-field">
            <input type="text" id="authEmailCode" placeholder="验证码" autocomplete="one-time-code" maxlength="6">
            <label class="auth-float-label" for="authEmailCode">验证码</label>
            <button type="button" class="acc-btn" id="authSendCodeBtn">获取验证码</button>
          </div>

          <div class="auth-row auth-field">
            <input type="password" id="authPassword" placeholder="密码" autocomplete="new-password">
            <label class="auth-float-label" for="authPassword">密码</label>
            <div class="auth-field-hint" id="authPasswordHint" hidden>至少 8 位</div>
          </div>

          <div class="auth-row auth-agree-row" id="authAgreeRow" hidden>
            <label class="auth-agree-label">
              <input type="checkbox" id="authAgreeCheck">
              <span>我已阅读并同意
                <a href="/terms" target="_blank" rel="noopener">《用户服务协议》</a>
                和
                <a href="/privacy" target="_blank" rel="noopener">《隐私政策》</a>
              </span>
            </label>
          </div>

          <div style="position:absolute;left:-9999px;top:-9999px;" aria-hidden="true">
            <input type="text" id="authHoneypot" name="website" tabindex="-1" autocomplete="off">
          </div>
          <div class="auth-error" id="authError"></div>
          <div class="auth-actions">
            <button type="button" class="acc-btn" id="authCancel">${isAuthPage() ? '返回' : '取消'}</button>
            <button type="button" class="acc-btn primary" id="authSubmit">登录</button>
          </div>
          <div class="auth-switch">
            <a href="javascript:;" id="authEmailLoginToggle" style="font-size:13px;">使用邮箱登录</a>
          </div>
        </div>
      </div>`;
    const authHost = isAuthPage() ? document.getElementById('authPageMount') : document.body;
    if (!authHost) {
      throw new Error('[account] 独立认证页缺少 #authPageMount');
    }
    authHost.insertAdjacentHTML('beforeend', modalHTML);
  }

  const authModal = document.getElementById('authModal');
  const authTitle = document.getElementById('authTitle');
  const authUser = document.getElementById('authUsername');
  const authPass = document.getElementById('authPassword');
  const authError = document.getElementById('authError');
  const authCancel = document.getElementById('authCancel');
  const authEmail = document.getElementById('authEmail');
  const authEmailCode = document.getElementById('authEmailCode');
  const authSendCodeBtn = document.getElementById('authSendCodeBtn');
  const authSubmit = document.getElementById('authSubmit');
  const authGithubButton = document.getElementById('authGithubButton');
  if (authGithubButton) {
    authGithubButton.addEventListener('click', function (event) {
      if (authMode === 'register' && !document.getElementById('authAgreeCheck').checked) {
        event.preventDefault();
        authError.textContent = '请先阅读并同意用户协议和隐私政策';
      }
    });
  }

  // 邮箱可用性实时校验：失焦时若为国内易被拦截的邮箱，输入框变红并
  // 在下方显示提示。不阻止提交——判断可能过时，真正发送时后端仍会校验。
  if (authEmail && window.fw.emailCheck) {
    window.fw.emailCheck.attach(authEmail);
  }

  // 登录/注册出错时让错误提示抖一下（反馈类动画）。
  //
  // 用 MutationObserver 而不是去改二十多处 authError.textContent = ...：
  // 那些赋值散落在各个校验分支里，逐个包一层容易漏；这里统一监听文本变化。
  // 成功提示（"验证码已发送…"）会把颜色设成绿色 #50c878，那种不抖。
  if (authError && window.MutationObserver) {
    let lastError = '';
    new MutationObserver(function () {
      const msg = authError.textContent || '';
      // 清空时把上一次的记录也清掉，否则同样的错误连续出现两次不会重放
      if (!msg) {
        lastError = '';
        return;
      }
      if (msg === lastError) return;
      lastError = msg;
      // 成功提示是绿色，不抖动
      if (authError.style.color === '#50c878') return;
      if (window.fw && window.fw.util && window.fw.util.replayAnim) {
        window.fw.util.replayAnim(authError, 'fw-shake');
      }
    }).observe(authError, { childList: true, characterData: true, subtree: true });
  }

  function renderAccountArea() {
    // 页面无 header 时跳过 UI 渲染，但 authchange 事件仍需派发
    if (!header) {
      window.dispatchEvent(new CustomEvent('authchange', { detail: { user: currentUser } }));
      return;
    }
    if (currentUser) {
      let avatarHtml;
      if (currentUser.avatar_url) {
        avatarHtml = '<img class="acc-avatar" src="' + esc(currentUser.avatar_url) + '" alt="">';
      } else {
        avatarHtml = window.fw.renderAvatar(currentUser.username, 'acc-avatar', false);
      }

      // 沙盒域名下用户主页位于主站，需使用绝对地址。
      // 主站域名由 fw.getDomain('') 提供。
      // 链接用 UID（fw.userLink 会查 idsByUsername），不用用户名。
      const isSandbox = location.hostname.indexOf('sandbox.') === 0;
      const profileUrl =
        (isSandbox ? window.fw.getDomain('') : '') +
        window.fw.userLink(currentUser.id != null ? currentUser.id : currentUser.username);

      accountArea.innerHTML =
        '<a href="' +
        profileUrl +
        '" ' +
        'class="acc-user" style="text-decoration:none;color:inherit;">' +
        avatarHtml +
        '<span class="acc-name">' +
        esc(currentUser.username) +
        '</span>' +
        '<span class="acc-unread-badge" id="accUnreadBadge" hidden></span>' +
        '</a>';
      refreshUnreadBadge();
    } else {
      accountArea.innerHTML =
        '<button type="button" class="acc-btn" id="accLogin">登录</button>' +
        '<button type="button" class="acc-btn primary" id="accRegister">注册</button>';
      document.getElementById('accLogin').addEventListener('click', function () {
        openAuth('login');
      });
      document.getElementById('accRegister').addEventListener('click', function () {
        openAuth('register');
      });
    }
    window.dispatchEvent(new CustomEvent('authchange', { detail: { user: currentUser } }));
    maybeShowEmailReminder();
  }

  // ---------- 未绑定邮箱的进站提示 ----------
  //
  // 后端已按注册时长分级（_lib/email-penalty.js），这里只负责提示。
  // 提示条每 24 小时最多出现一次，用户可手动关闭，避免每次刷新都弹。
  //
  // 分级文案与后端保持一致：
  //   stage 1（>7 天）  禁发言
  //   stage 2（>30 天） 加禁编辑
  //   stage 3（>90 天） 等同封禁
  const EMAIL_REMIND_KEY = 'fw-email-remind-at';
  const EMAIL_REMIND_INTERVAL = 24 * 60 * 60 * 1000;

  function maybeShowEmailReminder() {
    if (!currentUser) return;
    // 已绑定就不提示。bootstrap 现在只给 emailBound 布尔值，不再下发完整
    // 地址 —— 这里原本读 currentUser.email 会永远为 undefined，
    // 结果是"已绑定的用户也会看到绑定提示"。
    if (currentUser.emailBound) return;
    if (currentUser.is_owner) return; // 站长不提示

    const stage = Number(currentUser.emailPenaltyStage) || 0;
    if (stage <= 0) return; // 还在宽限期内，不打扰

    // 24 小时内不重复提示。
    try {
      const last = Number(localStorage.getItem(EMAIL_REMIND_KEY)) || 0;
      if (Date.now() - last < EMAIL_REMIND_INTERVAL) return;
    } catch (e) {}

    // 一律用底部横幅。
    //
    // 这里原先按"是不是用户页"分了两支，但两支都调用 renderEmailBanner，
    // 完全等价 —— 注释写的是"只在用户页提示"，代码却处处都提示，读代码
    // 的人会被误导。用户页本身有绑定表单是事实，但横幅不遮挡它，而且
    // 横幅带着"去绑定"入口，在其它页面同样有用，所以保留现在的行为。
    renderEmailBanner(stage);
  }

  function renderEmailBanner(stage) {
    if (document.getElementById('fwEmailBanner')) return;

    const MSG = {
      1: '你还没有绑定邮箱。注册已超过 7 天，发言功能已暂停。',
      2: '你还没有绑定邮箱。注册已超过 30 天，编辑与评分功能已暂停。',
      3: '你还没有绑定邮箱。注册已超过 90 天，内容操作已全部暂停。',
    };
    const text = MSG[stage] || MSG[1];

    const banner = document.createElement('div');
    banner.id = 'fwEmailBanner';
    const uid = currentUser.id != null ? currentUser.id : '';
    banner.innerHTML =
      '<div style="position:fixed;left:0;right:0;bottom:0;z-index:9000;' +
      'background:var(--bg-nav);border-top:1px solid #c08030;' +
      'padding:10px 16px;display:flex;align-items:center;gap:12px;' +
      'font-size:.85rem;color:var(--text-primary);box-shadow:0 -2px 12px rgba(0,0,0,.3);">' +
      '<span style="flex:1;">' +
      window.fw.esc(text) +
      '</span>' +
      '<a href="/users/' +
      encodeURIComponent(String(uid)) +
      '" style="white-space:nowrap;padding:4px 12px;background:#c08030;color:#fff;' +
      'border-radius:4px;text-decoration:none;font-size:.82rem;">去绑定</a>' +
      '<button type="button" id="fwEmailBannerClose" style="background:none;border:none;' +
      'color:var(--text-muted);cursor:pointer;font-size:1.1rem;line-height:1;padding:0 4px;">×</button>' +
      '</div>';

    document.body.appendChild(banner);

    function dismiss() {
      banner.remove();
      try {
        localStorage.setItem(EMAIL_REMIND_KEY, String(Date.now()));
      } catch (e) {}
    }

    const btn = document.getElementById('fwEmailBannerClose');
    if (btn) btn.addEventListener('click', dismiss);

    // 点了"去绑定"也记一次，避免到页面后又被提示
    const link = banner.querySelector('a[href^="/users/"]');
    if (link) link.addEventListener('click', dismiss);
  }

  // 读取未读消息数并显示于账号区。全局暴露 fw.refreshUnreadBadge()，
  // 供消息页读取消息后主动刷新。
  function refreshUnreadBadge() {
    if (!currentUser) return;
    fetch('/api/messages?count=1', { credentials: 'same-origin' })
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .then(function (d) {
        if (!d || typeof d.unread !== 'number') return;
        setUnreadBadge(d.unread);
      })
      .catch(function () {});
  }

  function setUnreadBadge(n) {
    const badge = document.getElementById('accUnreadBadge');
    if (!badge) return;
    if (n > 0) {
      badge.textContent = n > 99 ? '99+' : String(n);
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
  }

  window.fw.refreshUnreadBadge = refreshUnreadBadge;
  window.fw.setUnreadBadge = setUnreadBadge;

  function openAuth(mode) {
    if (!isAuthPage()) {
      navigateWithinSite(authPageUrl(mode, location.pathname + location.search + location.hash));
      return;
    }

    const targetPageMode = mode === 'register' ? 'register' : 'login';
    if (targetPageMode !== getAuthPageMode()) {
      navigateWithinSite(authPageUrl(mode, authReturnTo()));
      return;
    }

    window._authOpenedAt = Date.now();
    window._turnstileToken = null;
    authMode = mode;
    const isLogin = mode === 'login' || mode === 'email-login';
    authTitle.textContent = isLogin ? '登录' : '注册';
    authSubmit.textContent = isLogin ? '登录' : '注册';
    authPass.autocomplete = isLogin ? 'current-password' : 'new-password';
    updateAuthPageCopy(mode);
    const githubButton = document.getElementById('authGithubButton');
    if (githubButton) {
      githubButton.href =
        '/api/oauth/github/start?return=' +
        encodeURIComponent(authReturnTo() || '/') +
        '&mode=' +
        (mode === 'register' ? 'register' : 'login');
      document.getElementById('authGithubLabel').textContent =
        mode === 'register' ? '使用 GitHub 注册' : '使用 GitHub 登录';
    }

    const pageLoginLink = document.getElementById('authPageLoginLink');
    const pageRegisterLink = document.getElementById('authPageRegisterLink');
    if (pageLoginLink) {
      pageLoginLink.href = authPageUrl('login', authReturnTo());
      if (getAuthPageMode() === 'login') pageLoginLink.setAttribute('aria-current', 'page');
      else pageLoginLink.removeAttribute('aria-current');
    }
    if (pageRegisterLink) {
      pageRegisterLink.href = authPageUrl('register', authReturnTo());
      if (getAuthPageMode() === 'register') pageRegisterLink.setAttribute('aria-current', 'page');
      else pageRegisterLink.removeAttribute('aria-current');
    }

    // 邮箱登录切换链接：仅登录时显示，两种登录方式互为切换
    const emailToggle = document.getElementById('authEmailLoginToggle');
    if (emailToggle) {
      if (mode === 'register') {
        emailToggle.parentNode.hidden = true;
      } else {
        emailToggle.parentNode.hidden = false;
        emailToggle.textContent = mode === 'email-login' ? '使用用户名密码登录' : '使用邮箱登录';
        emailToggle.onclick = function () {
          openAuth(mode === 'email-login' ? 'login' : 'email-login');
        };
      }
    }

    const agreeRow = document.getElementById('authAgreeRow');
    const agreeCheck = document.getElementById('authAgreeCheck');

    // 清理上一次的倒计时和错误颜色
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    authError.style.color = '';
    authSendCodeBtn.disabled = false;
    authSendCodeBtn.textContent = '获取验证码';

    // 获取新增行的父节点，用来控制显隐
    //
    // 两行都是 flex：邮箱一行单独占满，验证码与「获取验证码」各占一半。
    // 不能用 'block' 恢复显示，那会让验证码行里的两个元素上下堆叠。
    const emailRow = authEmail.parentNode;
    const emailCodeRow = authEmailCode.parentNode;

    const oldTS = document.getElementById('authTurnstileRow');
    if (oldTS) oldTS.remove();

    const usernameHint = document.getElementById('authUsernameHint');
    const passwordHint = document.getElementById('authPasswordHint');
    if (usernameHint) usernameHint.hidden = mode !== 'register';
    if (passwordHint) passwordHint.hidden = mode !== 'register';

    // 邮箱登录模式下，用户名与密码行隐藏，只留邮箱 + 验证码
    const userRow = authUser.parentNode;
    const passRowEl = authPass.parentNode;
    if (mode === 'email-login') {
      userRow.style.display = 'none';
      passRowEl.style.display = 'none';
    } else {
      userRow.style.display = '';
      passRowEl.style.display = '';
    }

    if (mode === 'register') {
      // 显示邮箱和验证码行
      emailRow.style.display = 'flex';
      emailCodeRow.style.display = 'flex';

      // Turnstile 脚本仅在注册模式下按需加载
      if (!document.getElementById('cf-turnstile-script')) {
        const s = document.createElement('script');
        s.id = 'cf-turnstile-script';
        s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
        s.async = true;
        s.defer = true;
        document.head.appendChild(s);
      }
      const tsRow = document.createElement('div');
      tsRow.className = 'auth-row';
      tsRow.id = 'authTurnstileRow';
      tsRow.innerHTML = `<div class="cf-turnstile"
        data-sitekey="0x4AAAAAAE8tJGI6EDjjLnMO"
        data-callback="onTurnstileSuccess"
        data-expired-callback="onTurnstileExpire"
        data-error-callback="onTurnstileError"></div>`;

      const passRow = authPass.parentNode;
      passRow.parentNode.insertBefore(tsRow, passRow.nextSibling);

      // 通知 Turnstile 脚本渲染新容器
      if (window.turnstile && typeof window.turnstile.render === 'function') {
        try {
          window.turnstile.render(tsRow.querySelector('.cf-turnstile'));
        } catch (e) {}
      }

      agreeRow.hidden = false;
      agreeCheck.checked = false;
      authSubmit.disabled = true;
    } else if (mode === 'email-login') {
      // 邮箱登录：显示邮箱 + 验证码，隐藏密码与用户名
      emailRow.style.display = 'flex';
      emailCodeRow.style.display = 'flex';
      authEmail.placeholder = '邮箱';
      authEmailCode.placeholder = '验证码';

      agreeRow.hidden = true;
      agreeCheck.checked = false;
      authSubmit.disabled = false;
    } else {
      // 用户名密码登录：隐藏邮箱和验证码行
      emailRow.style.display = 'none';
      emailCodeRow.style.display = 'none';
      authEmail.placeholder = '邮箱';
      authEmailCode.placeholder = '验证码';

      agreeRow.hidden = true;
      agreeCheck.checked = false;
      authSubmit.disabled = false;
    }

    authError.textContent = '';
    authUser.value = '';
    authPass.value = '';
    authEmail.value = '';
    authEmailCode.value = '';
    authModal.hidden = false;
    // 打开弹窗时不自动把光标放进输入框（也不全选已有文字）——
    // 由用户自己点输入框。之前这里会 focus 到第一个输入框。
  }

  function updateAuthPageCopy(mode) {
    if (!isAuthPage()) return;
    const isRegister = mode === 'register';
    const isEmailLogin = mode === 'email-login';
    const heading = document.getElementById('accountPageTitle');
    const lead = document.querySelector('.account-page-lead');
    const kicker = document.querySelector('[data-auth-copy="kicker"]');
    const title = document.querySelector('[data-auth-copy="title"]');
    const intro = document.querySelector('[data-auth-copy="intro"]');
    const note = document.querySelector('[data-auth-copy="note"]');
    const formwrap = document.querySelector('.account-page-formwrap');
    if (heading) heading.textContent = isRegister ? '创建账号' : isEmailLogin ? '邮箱登录' : '登录';
    if (lead) {
      lead.textContent = isRegister
        ? '从一个名字开始，加入 Face\'s World 的探索与创作。'
        : '登录后继续探索、编辑和参与 Face\'s World 的世界。';
    }
    if (kicker) kicker.textContent = isRegister ? 'MAKE IT YOURS' : 'YOUR WORLD AWAITS';
    if (title) title.innerHTML = isRegister
      ? '从一个名字，<br>开始你的世界。'
      : '每一个世界，<br>都值得再次回来。';
    if (intro) {
      intro.textContent = isRegister
        ? '创建账号后，你可以参与页面创作、评分和社区讨论。'
        : '登录你的账号，继续阅读、创作，或与这里的世界保持联系。';
    }
    if (note) {
      note.innerHTML = isRegister
        ? '已经有账号？<a href="/login.html">直接登录</a>，继续你的探索与创作。'
        : '还没有账号？注册后即可加入 Face\'s World。';
    }
    if (formwrap) formwrap.setAttribute('aria-label', isRegister ? '注册表单' : isEmailLogin ? '邮箱登录表单' : '登录表单');
    document.title = (isRegister ? '注册' : isEmailLogin ? '邮箱登录' : '登录') + ' · Face\'s World维基';
    const meta = document.querySelector('meta[name="description"]');
    if (meta) meta.content = (isRegister ? '注册' : '登录') + ' Face\'s World 维基账号';
  }

  // 注册模式下，提交按钮的可用性由协议勾选与 Turnstile 验证共同决定
  (function bindRegisterControls() {
    const agreeCheck = document.getElementById('authAgreeCheck');

    function updateSubmitState() {
      if (authMode !== 'register') return;
      authSubmit.disabled = !agreeCheck.checked || !window._turnstileToken;
    }

    agreeCheck.addEventListener('change', updateSubmitState);

    window.onTurnstileSuccess = function (token) {
      window._turnstileToken = token;
      updateSubmitState();
    };
    window.onTurnstileExpire = function () {
      window._turnstileToken = null;
      updateSubmitState();
    };
    window.onTurnstileError = function () {
      window._turnstileToken = null;
      updateSubmitState();
    };
  })();

  // 验证码倒计时的定时器句柄。
  //
  // 声明必须早于 closeAuth：closeAuth 要清掉它，而 closeAuth 在第 415 行
  // 就定义了。函数声明会提升，`let` 不会 —— 依赖"运行时一定在声明之后
  // 调用"太脆弱，干脆提到使用点之前。
  let countdownTimer = null;

  function closeAuth() {
    // 关掉时停掉验证码倒计时，独立认证页返回时同样要清。
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    if (isAuthPage()) {
      navigateWithinSite(authReturnTo());
      return;
    }
    authModal.hidden = true;
  }

  authCancel.addEventListener('click', closeAuth);
  // 登录/注册弹窗里有输入框，点空白遮罩不再关闭（原来这里绑了
  // if (e.target === authModal) closeAuth()）—— 避免填到一半误触把输入
  // 清掉。取消按钮和 Esc 仍可关闭。

  // Esc 关闭弹窗。
  //
  // 挂在 document 上而不是 authModal 上：弹窗里的 focus 在 input 之间移动，
  // 但事件冒泡到 document 才能保证任何位置的 Esc 都能关（含焦点在按钮上）。
  //
  // 只处理弹窗打开时的 Esc，且不 preventDefault 之外的动作 —— 页面上可能
  // 还有别的组件监听 Esc（例如搜索框下拉），它们各自判断自己的状态。
  //
  // 独立登录/注册页沿用同一套语义：此时表单常驻显示，Esc 等于点「返回」，
  // 交给 closeAuth 软导航回 returnTo；输入法组合中的 Esc 仍然不处理。
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' && e.key !== 'Esc') return;
    if (authModal.hidden) return;
    // 输入法组合中按 Esc 是"取消输入"，不是"关弹窗"
    if (e.isComposing) return;
    e.preventDefault();
    closeAuth();
  });

  function apiPost(path, body) {
    return fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    }).then(function (r) {
      return r.json().then(function (data) {
        return { ok: r.ok, data: data };
      });
    });
  }

  authSendCodeBtn.addEventListener('click', async function () {
    const email = authEmail.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      authError.textContent = '请输入正确的邮箱地址';
      return;
    }

    authSendCodeBtn.disabled = true;
    const oldText = authSendCodeBtn.textContent;
    authSendCodeBtn.textContent = '发送中...';
    authError.textContent = '';

    try {
      // purpose：邮箱登录发 login 验证码，注册发 register 验证码。
      // 后端分别存 KV（code:login:... / code:register:...），互不通用。
      const purpose = authMode === 'email-login' ? 'login' : 'register';
      const res = await apiPost('/api/account/send-email-code', { email, purpose });
      if (res.ok && res.data.success) {
        authError.textContent = '验证码已发送，请查看邮件（可能被拦截在垃圾箱）';
        authError.style.color = '#50c878'; // 绿色提示
        // 开始倒计时
        let seconds = 60;
        authSendCodeBtn.textContent = `${seconds}s`;
        countdownTimer = setInterval(() => {
          seconds--;
          if (seconds <= 0) {
            clearInterval(countdownTimer);
            authSendCodeBtn.disabled = false;
            authSendCodeBtn.textContent = '获取验证码';
          } else {
            authSendCodeBtn.textContent = `${seconds}s`;
          }
        }, 1000);
      } else {
        authError.style.color = '#e05050';
        authError.textContent = (res.data && res.data.error) || '发送失败';
        authSendCodeBtn.disabled = false;
        authSendCodeBtn.textContent = oldText;
      }
    } catch (e) {
      authError.style.color = '#e05050';
      authError.textContent = '网络错误：' + e.message;
      authSendCodeBtn.disabled = false;
      authSendCodeBtn.textContent = oldText;
    }
  });

  authSubmit.addEventListener('click', function () {
    const u = authUser.value.trim();
    const p = authPass.value;

    if (authMode === 'login') {
      if (!u || !p) {
        authError.textContent = '请填写用户名和密码';
        return;
      }
      authSubmit.disabled = true;
      authSubmit.textContent = '提交中…';
      authError.textContent = '';

      apiPost('/api/account/login', { username: u, password: p })
        .then(function (res) {
          if (res.ok && res.data.user) {
            currentUser = res.data.user;
            renderAccountArea();
            closeAuth();
          } else {
            authError.textContent = (res.data && res.data.error) || '操作失败';
          }
        })
        .catch(function (e) {
          authError.textContent = '网络错误：' + e.message;
        })
        .finally(function () {
          authSubmit.disabled = false;
          authSubmit.textContent = '登录';
        });
      return;
    }

    // 邮箱验证码登录
    if (authMode === 'email-login') {
      const em = authEmail.value.trim();
      const ec = authEmailCode.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
        authError.textContent = '请输入正确的邮箱地址';
        return;
      }
      if (!/^\d{6}$/.test(ec)) {
        authError.textContent = '请输入 6 位邮箱验证码';
        return;
      }
      authSubmit.disabled = true;
      authSubmit.textContent = '提交中…';
      authError.textContent = '';

      apiPost('/api/account/login-email', { email: em, code: ec })
        .then(function (res) {
          if (res.ok && res.data.user) {
            currentUser = res.data.user;
            renderAccountArea();
            closeAuth();
          } else {
            authError.textContent = (res.data && res.data.error) || '操作失败';
          }
        })
        .catch(function (e) {
          authError.textContent = '网络错误：' + e.message;
        })
        .finally(function () {
          authSubmit.disabled = false;
          authSubmit.textContent = '登录';
        });
      return;
    }

    // 注册
    if (!u || u.length < 3 || u.length > 20) {
      authError.textContent = '用户名需 3-20 个字符';
      return;
    }
    if (!/^[a-zA-Z0-9_]+$/.test(u)) {
      authError.textContent = '用户名只能包含字母、数字、下划线';
      return;
    }
    if (/^\d+$/.test(u)) {
      authError.textContent = '用户名不能全是数字';
      return;
    }
    if (!p || p.length < 8) {
      authError.textContent = '密码至少 8 位';
      return;
    }

    // 邮箱与验证码：后端 /api/account/register 要求两者必填
    const email = (authEmail.value || '').trim();
    const emailCode = (authEmailCode.value || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      authError.textContent = '请输入正确的邮箱地址';
      return;
    }
    if (!emailCode) {
      authError.textContent = '请填写邮箱验证码';
      return;
    }
    if (!document.getElementById('authAgreeCheck').checked) {
      authError.textContent = '请先同意用户协议和隐私政策';
      return;
    }
    if (!window._turnstileToken) {
      authError.textContent = '请完成人机验证';
      return;
    }
    if (Date.now() - (window._authOpenedAt || 0) < 1500) {
      authError.textContent = '操作过快，请稍后再试';
      return;
    }

    const honeypot = document.getElementById('authHoneypot').value;
    if (honeypot) {
      authError.textContent = '注册失败';
      return;
    }

    authSubmit.disabled = true;
    authSubmit.textContent = '注册中…';
    authError.textContent = '';

    apiPost('/api/account/register', {
      username: u,
      password: p,
      email: email,
      emailCode: emailCode,
      website: honeypot,
      turnstileToken: window._turnstileToken,
    })
      .then(function (res) {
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
      .catch(function (e) {
        authError.textContent = '网络错误：' + e.message;
        authSubmit.disabled = false;
        authSubmit.textContent = '注册';
      });
  });

  window.fw.openAuth = openAuth;
  function syncAuthPage() {
    if (!isAuthPage()) {
      if (countdownTimer) {
        clearInterval(countdownTimer);
        countdownTimer = null;
      }
      if (authModal.parentNode !== document.body) document.body.appendChild(authModal);
      authCancel.textContent = '取消';
      authModal.hidden = true;
      return;
    }

    const mount = document.getElementById('authPageMount');
    if (!mount) throw new Error('[account] 独立认证页缺少 #authPageMount');
    if (authModal.parentNode !== mount) mount.appendChild(authModal);
    authCancel.textContent = '返回';

    const requestedMode = new URLSearchParams(location.search).get('mode');
    openAuth(
      getAuthPageMode() === 'register'
        ? 'register'
        : requestedMode === 'email-login'
          ? 'email-login'
          : 'login',
    );
    const oauthError = new URLSearchParams(location.search).get('oauth');
    const oauthMessages = {
      github_cancelled: '你已取消 GitHub 授权。',
      github_failed: 'GitHub 登录未完成，请稍后重试。',
      github_email_in_use: '这个 GitHub 邮箱已关联本站其他账号。请先用原账号登录；为保护账号安全，不会自动合并。',
      github_not_registered: '这个 GitHub 账号尚未注册本站，请切换到注册完成注册。',
      github_state: '登录验证已过期或无效，请重新尝试。',
      github_unavailable: 'GitHub 登录暂不可用，请稍后重试。',
    };
    if (oauthMessages[oauthError]) {
      authError.textContent = oauthMessages[oauthError];
    }
  }
  syncAuthPage();
  window.addEventListener('fw:page-change', syncAuthPage);

  window.fw.getCurrentUser = function () {
    return currentUser;
  };

  // 全局角色缓存。rolesReady 是并行拉取 bootstrap 与 roles 的 Promise。
  window.fw.roles = {
    activeUserIds: [],
    activeUsernames: [],
    usernamesById: {},
    idsByUsername: {},
    avatars: {},
    owners: [],
    admins: [],
    formerOwners: [],
    avatarsById: {},
    ownersById: [],
    adminsById: [],
    formerOwnersById: [],
  };
  window.fw.rolesLoaded = false;
  window.fw.rolesLoadFailed = false;

  // 生成用户主页链接。规范地址是 /users/<uid>——用户名可变，且原号主
  // 注销后可能被他人占用，用用户名做链接会指向错误的人。
  //
  // 拿不到 UID 时（roles 未加载完，或该用户已注销）退回用户名，
  // 服务端会把用户名路径 301 到 UID。
  window.fw.userLink = function (arg) {
    // 支持传 UID（数字）或用户名（字符串）
    let uid = null;
    if (typeof arg === 'number') {
      uid = arg;
    } else if (typeof arg === 'string') {
      const r = window.fw.roles || {};
      const map = r.idsByUsername || {};
      uid = map[arg] != null ? map[arg] : null;
    } else if (arg && typeof arg === 'object') {
      if (arg.id != null) uid = arg.id;
      else if (arg.username) {
        const r = window.fw.roles || {};
        const map = r.idsByUsername || {};
        uid = map[arg.username] != null ? map[arg.username] : null;
      }
    }
    if (uid != null) return '/users/' + encodeURIComponent(String(uid));
    const name = typeof arg === 'string' ? arg : (arg && arg.username) || '';
    return '/users/' + encodeURIComponent(name);
  };

  // 首屏闸门：账号区按钮（登录 / 注册 或 头像 + 用户名）与角色数据都到位后
  // 才放行渲染，避免页头先空着、稍后多出两个按钮把整页往下顶。
  window.fw.rolesReady = Promise.all([
    fetch('/api/account/bootstrap', { credentials: 'same-origin' })
      .then(function (r) {
        return r.json();
      })
      .catch(function () {
        return { user: null };
      }),
    fetch('/api/meta/roles', { credentials: 'same-origin' })
      .then(function (r) {
        return r.json();
      })
      .catch(function () {
        return { roles: null };
      }),
  ])
    .then(function (results) {
      const bootstrapData = results[0] || {};
      const rolesData = results[1] || {};

      currentUser = bootstrapData.user || null;

      // 用户选定的样式插件 id，挂到 fw 上供 js/plugins.js 读取。
      //
      // 为什么走这里而不是让 plugins.js 自己再请求一次：bootstrap 已经
      // 查过 users 表了，再查一次是多余往返。account.js 是唯一调用
      // bootstrap 的地方，顺手把字段透出去成本为零。
      window.fw.stylePluginId = (currentUser && currentUser.stylePluginId) || '';

      renderAccountArea();

      const r = rolesData.roles;
      if (!r) {
        window.fw.rolesLoadFailed = true;
      } else {
        window.fw.roles = {
          activeUserIds: r.activeUserIds || [],
          activeUsernames: r.activeUsernames || [],
          usernamesById: r.usernamesById || {},
          idsByUsername: r.idsByUsername || {},
          avatars: r.avatars || {},
          owners: r.owners || [],
          admins: r.admins || [],
          formerOwners: r.formerOwners || [],
          avatarsById: r.avatarsById || {},
          ownersById: r.ownersById || [],
          adminsById: r.adminsById || [],
          formerOwnersById: r.formerOwnersById || [],
        };
      }
      window.fw.rolesLoaded = true;
    })
    .catch(function () {
      currentUser = null;
      renderAccountArea();
      window.fw.rolesLoaded = true;
      window.fw.rolesLoadFailed = true;
    });
  if (typeof window.fw.bootTask === 'function') {
    window.fw.bootTask(window.fw.rolesReady);
  }

  // 判断记录的作者账号是否仍存在
  //
  // 记录含 authorId 时查询 activeUserIds，否则查询 activeUsernames
  // （旧数据无 id）。
  window.fw.authorIsAlive = function (record) {
    if (!record) return false;
    const r = window.fw.roles || { activeUserIds: [], activeUsernames: [] };
    if (record.authorId != null) {
      return r.activeUserIds.indexOf(record.authorId) !== -1;
    }
    if (record.author) {
      return r.activeUsernames.indexOf(record.author) !== -1;
    }
    return false;
  };

  // 渲染头像。优先以 userId 查询，缺失时回退至用户名。
  window.fw.renderAvatar = function (name, cssClass, isDeleted, userId) {
    const r = window.fw.roles || { avatars: {}, avatarsById: {} };

    if (isDeleted) {
      return '<div class="' + cssClass + ' is-deleted" style="background:#333;color:#666;">×</div>';
    }

    let avatarUrl = null;
    if (userId != null && r.avatarsById && r.avatarsById[userId]) {
      avatarUrl = r.avatarsById[userId];
    } else if (r.avatars && r.avatars[name]) {
      avatarUrl = r.avatars[name];
    }

    if (avatarUrl) {
      return '<img class="' + cssClass + '" src="' + esc(avatarUrl) + '" alt="">';
    }

    // 首字母 + 色相由用户名哈希决定
    const safeName = name || '?';
    const initial = safeName.charAt(0).toUpperCase();
    let hue = 0;
    for (let i = 0; i < safeName.length; i++) {
      hue = (hue * 31 + safeName.charCodeAt(i)) % 360;
    }
    return (
      '<div class="' +
      cssClass +
      '" style="background:hsl(' +
      hue +
      ',55%,38%)">' +
      esc(initial) +
      '</div>'
    );
  };

  // 渲染用户名与角色标签。存在 userId 时优先以 id 匹配，避免同名误伤。
  window.fw.displayName = function (name, userId) {
    if (!name) return '';
    const r = window.fw.roles || {
      owners: [],
      admins: [],
      formerOwners: [],
      ownersById: [],
      adminsById: [],
      formerOwnersById: [],
    };

    let tag = '';

    if (userId != null) {
      if (r.ownersById && r.ownersById.indexOf(userId) !== -1) {
        tag = '<span class="role-tag owner">站长</span>';
      } else if (r.formerOwnersById && r.formerOwnersById.indexOf(userId) !== -1) {
        tag = '<span class="role-tag former-owner">旧站长</span>';
      } else if (r.adminsById && r.adminsById.indexOf(userId) !== -1) {
        tag = '<span class="role-tag admin">管理员</span>';
      }
    } else {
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

  // 取当前用户名（纯文本，用于拼接链接）
  //
  // 存在 id 且可查询时返回当前名，否则返回 fallback（快照名）。
  window.fw.liveUsername = function (userId, fallbackName) {
    if (userId == null) return fallbackName || '';
    const r = window.fw.roles || {};
    const m = r.usernamesById || {};
    return m[userId] || fallbackName || '';
  };

  // 按 userId 渲染显示名。查询 roles.usernamesById 以获得实时用户名。
  // 该函数是"改名无需同步历史数据"的基础设施。
  //
  // 三分支：
  //   有 id 且可查到   当前名 + 角色标签
  //   有 id 但查不到   视为已注销，以 fallbackName 快照显示，附 de-registered 样式
  //   无 id            回退至 fallbackName（旧数据）
  window.fw.displayNameById = function (userId, fallbackName) {
    if (userId == null) {
      return fallbackName ? esc(fallbackName) : '';
    }

    const r = window.fw.roles || {};
    const usernamesById = r.usernamesById || {};
    const username = usernamesById[userId];

    if (!username) {
      const displayFallback = fallbackName || 'de-registered';
      return '<span class="deleted-user">' + esc(displayFallback) + '</span>';
    }

    return window.fw.displayName(username, userId);
  };
})();
