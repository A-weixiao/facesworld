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

  var isMobile = window.innerWidth <= 768;
  var forceExpand = html.hasAttribute('data-force-expand-sidebar');

  if (isMobile) {
    // 移动端一律收起侧栏
    html.classList.add('sidebar-collapsed');
  } else if (forceExpand) {
    // PC 端 + 强制展开页面
    html.classList.remove('sidebar-collapsed');
  } else {
    // PC 端普通页面：跟随 localStorage
    var sc = localStorage.getItem('sidebarCollapsed');
    if (sc === null) sc = 'true';
    if (sc === 'true') html.classList.add('sidebar-collapsed');
  }
})();