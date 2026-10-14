// 布局注入 + 主题切换 + 侧栏折叠
// 依赖：window.fw.esc、window.fw.isNarrowViewport（theme-init.js 挂载）

// 注入 header / sidebar / footer
(function M3_layout() {
  'use strict';
  // 注入 favicon（全站统一）
  // 放在这里因为所有页面都引了 layout.js，改一处全站生效
  (function injectFavicon() {
    if (document.querySelector('link[rel="icon"]')) return;

    const icon = document.createElement('link');
    icon.rel = 'icon';
    icon.type = 'image/x-icon';
    icon.href = '/favicon.ico';
    document.head.appendChild(icon);

    const apple = document.createElement('link');
    apple.rel = 'apple-touch-icon';
    apple.href = '/apple-touch-icon.png';
    document.head.appendChild(apple);
  })();

  // ----- Header -----
  // 按 <html data-theme> 自动选择标题 / 副标题
  // 页面可用 <html data-header-title="..." data-header-subtitle="..."> 覆盖
  // 想完全自定义头的页面，加 data-custom-header 并自己写内容
  const headerEl = document.querySelector('.site-header');
  const isCustomHeader = headerEl && headerEl.hasAttribute('data-custom-header');
  if (headerEl && !isCustomHeader) {
    const htmlEl = document.documentElement;
    const currentTheme = htmlEl.getAttribute('data-theme');

    // 板式 → 默认标题
    const THEME_HEADERS = {
      moonlight: { title: '月之明', subtitle: '海上生明月' }
    };

    let headerTitle = "Face's World";
    let headerSubtitle = '与脸共度余生';

    if (THEME_HEADERS[currentTheme]) {
      headerTitle = THEME_HEADERS[currentTheme].title;
      headerSubtitle = THEME_HEADERS[currentTheme].subtitle;
    }

    // 页面属性可覆盖（任何板式通用）
    if (htmlEl.hasAttribute('data-header-title')) {
      headerTitle = htmlEl.getAttribute('data-header-title');
    }
    if (htmlEl.hasAttribute('data-header-subtitle')) {
      headerSubtitle = htmlEl.getAttribute('data-header-subtitle');
    }

    const hEsc = window.fw.esc;

    headerEl.innerHTML = `
      <div class="header-center">
        <h1><a href="/">${hEsc(headerTitle)}</a></h1>
        <div class="subtitle">${hEsc(headerSubtitle)}</div>
      </div>
      <div class="theme-toggle-wrapper">
        <div class="theme-switch" id="themeSwitch">
          <div class="option" data-theme="light" id="themeSun">☀</div>
          <div class="option" data-theme="dark" id="themeMoon">☽</div>
        </div>
      </div>
    `;
  }

  // ===== 侧栏 =====
  // 两个域名各有独立侧栏：
  //   主站   → 内容为主（社区、页面、功能管理）
  //   沙盒站 → 创作为主（创作资源、功能管理）

  const MAIN_HOST_SIDEBAR = 'https://facesworld.gn0.cc';
  const SANDBOX_HOST_SIDEBAR = 'https://sandbox.facesworld.gn0.cc';
  const isSandboxHost = location.hostname === 'sandbox.facesworld.gn0.cc';

  // 沙盒站下，指向主站的链接要用绝对地址
  const m = isSandboxHost ? MAIN_HOST_SIDEBAR : '';
  const s = isSandboxHost ? '' : SANDBOX_HOST_SIDEBAR;   // "沙盒站"链接
  const h = isSandboxHost ? MAIN_HOST_SIDEBAR : '';      // "主页"链接

  // ---- 主站侧栏 ----
  const mainSidebarHTML = `
    <div class="sidebar-section">
      <div class="section-title">站点导航</div>
      <ul>
        <li><a href="${h || '/'}">主页</a></li>
        <li><a href="${SANDBOX_HOST_SIDEBAR}/">沙盒站</a></li>
      </ul>
    </div>
    <div class="sidebar-section">
      <div class="section-title">社区</div>
      <ul>
        <li><a href="/rules">站规</a></li>
        <li><a href="/admin-guide">管理员守则</a></li>
      </ul>
    </div>
    <div class="sidebar-section" data-cols="2">
      <div class="section-title">页面</div>
      <ul data-grid="2">
        <li><a href="/regions">区域</a></li>
        <li><a href="/random-region">随机区域</a></li>
        <li><a href="/entities">生物</a></li>
        <li><a href="/random-entity">随机生物</a></li>
        <li><a href="/objects">物品</a></li>
        <li><a href="/random-object">随机物品</a></li>
        <li><a href="/events">事件</a></li>
        <li><a href="/random-event">随机事件</a></li>
        <li><a href="/themes">原创板式</a></li>
        <li><a href="/random-theme">随机原创板式</a></li>
        <li><a href="/old-hub">旧页面</a></li>
        <li><a href="/trimmed-hub">保留页</a></li>
      </ul>
    </div>
    <div class="sidebar-section">
      <div class="section-title">功能与管理</div>
      <ul>
        <li><a href="/search">页面搜索</a></li>
        <li><a href="/users">用户搜索</a></li>
        <li><a href="/review">审核页</a></li>
      </ul>
    </div>
  `;

  // ---- 沙盒站侧栏 ----
  const sandboxSidebarHTML = `
    <div class="sidebar-section">
      <div class="section-title">站点导航</div>
      <ul>
        <li><a href="${MAIN_HOST_SIDEBAR}/">主页</a></li>
        <li><a href="/">沙盒站</a></li>
      </ul>
    </div>
    <div class="sidebar-section">
      <div class="section-title">创作资源</div>
      <ul>
        <li><a href="/local--files">站内图片</a></li>
        <li><a href="/tutorial">创作者教程</a></li>
      </ul>
    </div>
    <div class="sidebar-section">
      <div class="section-title">功能</div>
      <ul>
        <li><a href="/search">草稿搜索</a></li>
      </ul>
    </div>
  `;

  const sidebarEl = document.getElementById('leftSidebar');
  if (sidebarEl && !sidebarEl.innerHTML.trim()) {
    sidebarEl.innerHTML = isSandboxHost ? sandboxSidebarHTML : mainSidebarHTML;
  }

  // 页脚
  const footerEl = document.querySelector('.site-footer');
  if (footerEl && !footerEl.innerHTML.trim()) {
    footerEl.innerHTML = `
      <div class="footer-links">
        <a href="/terms">用户服务协议</a>
        <span class="footer-sep">·</span>
        <a href="/privacy">隐私政策</a>
        <span class="footer-sep">·</span>
        <a href="/privacy#版权投诉">版权投诉</a>
      </div>
      <div>© Face's World维基 · 未经许可，禁止转载或商用</div>
    `;
  }
})();


// 主题切换（特殊板式不接管）
(function M4_theme() {
  'use strict';

  const html = document.documentElement;
  const currentTheme = html.getAttribute('data-theme');
  const isSpecialTheme = currentTheme && currentTheme !== 'dark' && currentTheme !== 'light';
  if (isSpecialTheme) return;

  let themeTransitionTimer = null;

  function updateThemeSwitchUI() {
    const current = html.getAttribute('data-theme');
    const opts = document.querySelectorAll('.theme-switch .option');
    for (let i = 0; i < opts.length; i++) {
      opts[i].classList.toggle('active', opts[i].getAttribute('data-theme') === current);
    }
  }

  document.addEventListener('click', function(e) {
    const opt = e.target.closest && e.target.closest('.theme-switch .option');
    if (!opt) return;
    const theme = opt.getAttribute('data-theme');
    if (theme !== 'light' && theme !== 'dark') return;
    e.preventDefault();

    if (html.getAttribute('data-theme') === theme) return;

    // .theme-transitioning 让所有元素在 350ms 内平滑变色
    html.classList.add('theme-transitioning');
    html.setAttribute('data-theme', theme);
    try { localStorage.setItem('theme', theme); } catch (e) {}
    updateThemeSwitchUI();

    clearTimeout(themeTransitionTimer);
    themeTransitionTimer = setTimeout(function() {
      html.classList.remove('theme-transitioning');
    }, 400);
  });

  setTimeout(updateThemeSwitchUI, 0);
})();


// 侧栏折叠
(function M5_sidebar() {
  'use strict';

  const html = document.documentElement;
  const sidebarEl = document.getElementById('leftSidebar');
  const sidebarToggle = document.getElementById('sidebarToggle');

  if (sidebarToggle) {
    sidebarToggle.addEventListener('click', function(e) {
      e.preventDefault();
      const isCollapsed = html.classList.toggle('sidebar-collapsed');
      try { localStorage.setItem('sidebarCollapsed', isCollapsed ? 'true' : 'false'); } catch (e) {}
    });
  }

  // 窄屏下点击侧栏外部自动收起
  document.addEventListener('click', function(e) {
    const isNarrow = window.fw.isNarrowViewport ? window.fw.isNarrowViewport() : false;
    if (isNarrow && sidebarEl && sidebarToggle) {
      const isCollapsed = html.classList.contains('sidebar-collapsed');
      if (!isCollapsed) {
        const target = e.target;
        if (!sidebarEl.contains(target) && target !== sidebarToggle && !sidebarToggle.contains(target)) {
          html.classList.add('sidebar-collapsed');
        }
      }
    }
  });

  // 视口跨越窄/宽边界时切默认状态
  let resizeTimer;
  let wasNarrow = window.fw.isNarrowViewport ? window.fw.isNarrowViewport() : false;

  window.addEventListener('resize', function() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function() {
      const isNarrow = window.fw.isNarrowViewport ? window.fw.isNarrowViewport() : false;

      if (isNarrow === wasNarrow) return;
      wasNarrow = isNarrow;

      if (isNarrow) {
        html.classList.add('sidebar-collapsed');
      } else {
        let sc = null;
        try { sc = localStorage.getItem('sidebarCollapsed'); } catch (e) {}
        if (sc === 'false') {
          html.classList.remove('sidebar-collapsed');
        } else {
          html.classList.add('sidebar-collapsed');
        }
      }
    }, 200);
  });
})();