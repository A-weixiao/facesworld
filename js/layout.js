// 布局注入、主题切换、侧栏折叠
// 依赖：fw.esc / fw.isNarrowViewport（由 theme-init.js 挂载）
//
// 职责：
//   1. 向 .site-header / #leftSidebar / .site-footer 注入内容
//   2. 处理深浅主题切换
//   3. 处理侧栏展开与折叠
//
// 站点配置由 layout-sites.js 提供（window.fwSites）。layout-sites.js
// 未加载时使用本文件内置的 FALLBACK 兜底，保证老页面不报错。

(function M3_layout() {
  'use strict';

  // ============================================================
  // 兜底配置
  // ============================================================
  //
  // 完整配置在 layout-sites.js 中。此处仅保留主站的最小配置，
  // 保证未引入 layout-sites.js 的页面可正常渲染。
  //
  // 新增站点时必须同步更新两处：
  //   layout-sites.js 的 window.fwSites
  //   本文件 FALLBACK（仅在需要兼容老页面时）
  const FALLBACK = {
    main: {
      header: null,
      // FALLBACK 仅在 layout-sites.js 未加载时生效。所有 HTML 通过
      // boot.js 加载时均会先加载 layout-sites.js，因此本分支实际不会
      // 触发。保留是防止单独引用 layout.js 的老页面报错。
      sidebar: `
        <div class="sidebar-section">
          <div class="section-title">站点导航</div>
          <ul data-grid="6">
            <li data-span="3"><a data-host="main" data-path="/" href="#">主站</a></li>
            <li data-span="3"><a data-host="sandbox" data-path="/" href="#">沙盒站</a></li>
            <li data-span="3"><a data-host="admin" data-path="/" href="#">职员站</a></li>
            <li data-span="3"><a data-host="other" data-path="/" href="#">其他站点</a></li>
          </ul>
        </div>`,
      footer: null,
    },
  };

  // ============================================================
  // 站点识别
  // ============================================================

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

  // ============================================================
  // Header 注入
  // ============================================================

  const headerEl = document.querySelector('.site-header');
  const isCustomHeader = headerEl && headerEl.hasAttribute('data-custom-header');
  if (headerEl && !isCustomHeader) {
    const htmlEl = document.documentElement;
    const currentTheme = htmlEl.getAttribute('data-theme');

    // 板式对标题的覆盖表。当 data-theme 为已登记的板式时，
    // 使用对应标题，而非站点默认标题。
    const THEME_HEADERS = {
      moonlight: { title: '月之明', subtitle: '海上生明月' },
    };

    let headerTitle = "Face's World";
    let headerSubtitle = '与脸共度余生';
    let headerImage = '';

    // 优先顺序：站点配置 → 板式覆盖 → 页面属性
    if (SITE.header) {
      if (SITE.header.title) headerTitle = SITE.header.title;
      if (SITE.header.subtitle) headerSubtitle = SITE.header.subtitle;
      if (SITE.header.image !== undefined) headerImage = SITE.header.image;
    }

    if (THEME_HEADERS[currentTheme]) {
      headerTitle = THEME_HEADERS[currentTheme].title;
      headerSubtitle = THEME_HEADERS[currentTheme].subtitle;
    }

    if (htmlEl.hasAttribute('data-header-title')) {
      headerTitle = htmlEl.getAttribute('data-header-title');
    }
    if (htmlEl.hasAttribute('data-header-subtitle')) {
      headerSubtitle = htmlEl.getAttribute('data-header-subtitle');
    }

    // 应用头图。'none' 表示不显示。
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
      </div>`;
  }

  // ============================================================
  // 侧栏注入
  // ============================================================

  const sidebarEl = document.getElementById('leftSidebar');
  if (sidebarEl && !sidebarEl.innerHTML.trim()) {
    sidebarEl.innerHTML = SITE.sidebar || '';
  }

  // ============================================================
  // Footer 注入
  // ============================================================

  // 默认页脚。链接指向主站，使用相对路径以避免硬编码域名。
  // 子站页面的页脚在 layout-sites.js 中未单独配置时也会用此处的内容，
  // 相对路径会自然指向当前域名，因此需要跨站时由 layout-sites.js 覆盖。
  const DEFAULT_FOOTER = `
    <div class="footer-links">
      <a data-host="main" data-path="/terms" href="/terms">用户服务协议</a>
      <span class="footer-sep">·</span>
      <a data-host="main" data-path="/privacy" href="/privacy">隐私政策</a>
      <span class="footer-sep">·</span>
      <a data-host="main" data-path="/privacy#版权投诉" href="/privacy#版权投诉">版权投诉</a>
    </div>
    <div>©2026 Face's World维基 · 如无特殊声明，遵循 <a href="https://creativecommons.org/licenses/by-sa/4.0/deed.zh" target="_blank" rel="noopener" style="color:inherit;text-decoration:underline;">CC BY-SA 4.0</a> 协议</div>`;

  const footerEl = document.querySelector('.site-footer');
  if (footerEl && !footerEl.innerHTML.trim()) {
    footerEl.innerHTML = SITE.footer || DEFAULT_FOOTER;
  }

  // ============================================================
  // 跨站链接的动态主机替换
  // ============================================================
  //
  // 带 data-host 属性的链接在页面渲染后由本段补全 host，避免在
  // HTML 中硬编码子站域名。延迟 100ms 是为了让 fw.getDomain 在
  // 其他模块初始化完成后执行。
  setTimeout(() => {
    document.querySelectorAll('[data-host]').forEach((el) => {
      const host = el.getAttribute('data-host');
      el.href = window.fw.getDomain(host === 'main' ? '' : host) + el.getAttribute('data-path');
    });
  }, 100);
})();

// ============================================================
// 主题切换
// ============================================================
//
// 仅对深色 / 浅色两套默认板式生效。data-theme 为其他值（如
// moonlight）时本段整体跳过，由板式 CSS 自行处理配色。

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

  document.addEventListener('click', function (e) {
    const opt = e.target.closest && e.target.closest('.theme-switch .option');
    if (!opt) return;
    const theme = opt.getAttribute('data-theme');
    if (theme !== 'light' && theme !== 'dark') return;
    e.preventDefault();

    if (html.getAttribute('data-theme') === theme) return;

    // .theme-transitioning 使所有元素的颜色、边框、阴影在 350ms 内
    // 平滑过渡。transition 属性刻意不包含 color——深色与浅色切换
    // 的中段文字色与背景色会交叉重合，出现短暂的文字消隐。
    html.classList.add('theme-transitioning');
    html.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('theme', theme);
    } catch (e) {}
    updateThemeSwitchUI();

    clearTimeout(themeTransitionTimer);
    themeTransitionTimer = setTimeout(function () {
      html.classList.remove('theme-transitioning');
    }, 400);
  });

  setTimeout(updateThemeSwitchUI, 0);
})();

// ============================================================
// 侧栏折叠
// ============================================================
//
// 折叠状态存储于 localStorage 的 sidebarCollapsed。
// 窄屏下点击侧栏外部自动收起。视口跨越窄 / 宽边界时按 localStorage
// 中的偏好恢复。

(function M5_sidebar() {
  'use strict';

  const html = document.documentElement;
  const sidebarEl = document.getElementById('leftSidebar');
  const sidebarToggle = document.getElementById('sidebarToggle');

  if (sidebarToggle) {
    sidebarToggle.addEventListener('click', function (e) {
      e.preventDefault();
      const isCollapsed = html.classList.toggle('sidebar-collapsed');
      try {
        localStorage.setItem('sidebarCollapsed', isCollapsed ? 'true' : 'false');
      } catch (e) {}
    });
  }

  // 窄屏下点击侧栏外部自动收起
  document.addEventListener('click', function (e) {
    const isNarrow = window.fw.isNarrowViewport ? window.fw.isNarrowViewport() : false;
    if (isNarrow && sidebarEl && sidebarToggle) {
      const isCollapsed = html.classList.contains('sidebar-collapsed');
      if (!isCollapsed) {
        const target = e.target;
        if (
          !sidebarEl.contains(target) &&
          target !== sidebarToggle &&
          !sidebarToggle.contains(target)
        ) {
          html.classList.add('sidebar-collapsed');
        }
      }
    }
  });

  // 视口跨越窄 / 宽边界时按偏好恢复折叠状态
  let resizeTimer;
  let wasNarrow = window.fw.isNarrowViewport ? window.fw.isNarrowViewport() : false;

  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      const isNarrow = window.fw.isNarrowViewport ? window.fw.isNarrowViewport() : false;

      if (isNarrow === wasNarrow) return;
      wasNarrow = isNarrow;

      if (isNarrow) {
        html.classList.add('sidebar-collapsed');
      } else {
        let sc = null;
        try {
          sc = localStorage.getItem('sidebarCollapsed');
        } catch (e) {}
        if (sc === 'false') {
          html.classList.remove('sidebar-collapsed');
        } else {
          html.classList.add('sidebar-collapsed');
        }
      }
    }, 200);
  });
})();
