/* ==============================================================
   theme-init.js — 主题/侧栏初始化（在 <head> 里同步执行）
   用途：消除 FOUC（主题闪烁）和 FOUG（侧栏动画闪烁）。
   依赖：无。必须在 common.css 之前加载。
   ============================================================== */
(function() {
  var html = document.documentElement;

  // 主题
  var t = html.getAttribute('data-theme');
  if (!t || t === 'dark' || t === 'light') {
    var stored = localStorage.getItem('theme');
    if (stored) html.setAttribute('data-theme', stored);
  }

  // ★ 用 matchMedia 代替 innerWidth
  var isMobile = window.matchMedia('(max-width: 768px)').matches;
  var forceExpand = html.hasAttribute('data-force-expand-sidebar');

  if (isMobile) {
    html.classList.add('sidebar-collapsed');
  } else if (forceExpand) {
    html.classList.remove('sidebar-collapsed');
  } else {
    var sc = localStorage.getItem('sidebarCollapsed');
    if (sc === null) sc = 'true';
    if (sc === 'true') html.classList.add('sidebar-collapsed');
  }
})();