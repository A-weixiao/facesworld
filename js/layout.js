// 布局注入 + 主题切换 + 侧栏折叠
// 依赖：window.fw.esc、window.fw.isNarrowViewport（theme-init.js 挂载）

// 注入 header / sidebar / footer
(function M3_layout() {
  'use strict';

  // ----- 兜底配置（layout-sites.js 未加载时用）-----
  // 完整版在 layout-sites.js。这里只放主站的最小配置，
  // 保证老页面在没引 layout-sites.js 时不崩。
  const FALLBACK = {
    main: {
      header: null,
      sidebar: `
        <div class="sidebar-section">
          <div class="section-title">站点导航</div>
          <ul data-grid="6">
            <li><a href="https://facesworld.gn0.cc/">主页</a></li>
            <li><a href="https://sandbox.facesworld.gn0.cc/">沙盒站</a></li>
            <li><a href="https://admin.facesworld.gn0.cc/">职员站</a></li>
          </ul>
        </div>
      `,
      footer: null
    }
  };

  // ----- 站点识别 -----
  const SITES = window.fwSites || {};

  function detectSite() {
    const h = location.hostname;
    for (const key in SITES) {
      if (key === 'main') continue;
      if (h === key || h.indexOf(key + '.') === 0) return key;
    }
    return 'main';
  }

  const CURRENT_SITE = detectSite();

  function getSiteConfig() {
    return SITES[CURRENT_SITE] || FALLBACK[CURRENT_SITE] || FALLBACK.main;
  }

  const SITE = getSiteConfig();

  // ----- Header -----
  const headerEl = document.querySelector('.site-header');
  const isCustomHeader = headerEl && headerEl.hasAttribute('data-custom-header');
  if (headerEl && !isCustomHeader) {
    const htmlEl = document.documentElement;
    const currentTheme = htmlEl.getAttribute('data-theme');

    const THEME_HEADERS = {
      moonlight: { title: '月之明', subtitle: '海上生明月' }
    };

    let headerTitle = "Face's World";
    let headerSubtitle = '与脸共度余生';
    let headerImage = '';

    // 1. 站点配置
    if (SITE.header) {
      if (SITE.header.title)    headerTitle = SITE.header.title;
      if (SITE.header.subtitle) headerSubtitle = SITE.header.subtitle;
      if (SITE.header.image !== undefined) headerImage = SITE.header.image;
    }

    // 2. 板式覆盖站点
    if (THEME_HEADERS[currentTheme]) {
      headerTitle = THEME_HEADERS[currentTheme].title;
      headerSubtitle = THEME_HEADERS[currentTheme].subtitle;
    }

    // 3. 页面属性覆盖一切
    if (htmlEl.hasAttribute('data-header-title')) {
      headerTitle = htmlEl.getAttribute('data-header-title');
    }
    if (htmlEl.hasAttribute('data-header-subtitle')) {
      headerSubtitle = htmlEl.getAttribute('data-header-subtitle');
    }

    // 应用头图
    if (headerImage === 'none') {
      htmlEl.style.setProperty('--header-image', 'none');
    } else if (headerImage) {
      htmlEl.style.setProperty('--header-image', 'url("' + headerImage + '")');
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

  // ----- 侧栏 -----
  const sidebarEl = document.getElementById('leftSidebar');
  if (sidebarEl && !sidebarEl.innerHTML.trim()) {
    sidebarEl.innerHTML = SITE.sidebar || '';
  }

  // ----- 页脚 -----
  const DEFAULT_FOOTER = `
    <div class="footer-links">
      <a href="https://facesworld.gn0.cc/terms">用户服务协议</a>
      <span class="footer-sep">·</span>
      <a href="https://facesworld.gn0.cc/privacy">隐私政策</a>
      <span class="footer-sep">·</span>
      <a href="https://facesworld.gn0.cc/privacy#版权投诉">版权投诉</a>
    </div>
    <div>© Face's World维基 · 未经授权，禁止转载或商用</div>
  `;

  const footerEl = document.querySelector('.site-footer');
  if (footerEl && !footerEl.innerHTML.trim()) {
    footerEl.innerHTML = SITE.footer || DEFAULT_FOOTER;
  }

  // 动态替换所有带 data-host 属性的链接
  setTimeout(() => {
    document.querySelectorAll('[data-host]').forEach(el => {
      const host = el.getAttribute('data-host');
      el.href = window.fw.getDomain(host === 'main' ? '' : host) + el.getAttribute('data-path');
    });
  }, 100);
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