/* ==============================================================
   layout.js — 布局注入 + 主题切换 + 侧栏折叠

   ⚠️ 提供：
     · 注入 header / sidebar / footer 到 .site-header / #leftSidebar / .site-footer
     · 主题切换（.theme-switch 点击）
     · 侧栏折叠（#sidebarToggle 点击）

   ⚠️ 依赖：
     · window.fw.esc（来自 core.js）
     · window.fw.isNarrowViewport（由 theme-init.js 在 <head> 中同步挂载）
   ============================================================== */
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
        <h1><a href="/">Face's World</a></h1>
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
        <li><a href="/">主页</a></li>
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
      <div class="section-title">创作者工具</div>
      <ul>
        <li><a href="/local--files.html">站内图片</a></li>
      </ul>
    </div>
    <div class="sidebar-section">
      <div class="section-title">功能与管理</div>
      <ul>
        <li><a href="/search.html">页面搜索</a></li>
        <li><a href="/users.html">用户搜索</a></li>
        <li><a href="/themes.html">原创板式</a></li>
        <li><a href="/review.html">审核页</a></li>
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