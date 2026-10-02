/* ==============================================================
   theme-init.js — 主题/侧栏初始化（在 <head> 里同步执行）
   用途：消除 FOUC（主题闪烁）和 FOUG（侧栏动画闪烁）。
   依赖：无。必须在 common.css 之前加载。
   ============================================================== */
(function() {
  const html = document.documentElement;

  // 主题
  const t = html.getAttribute('data-theme');
  if (!t || t === 'dark' || t === 'light') {
    try {
      const stored = localStorage.getItem('theme');
      if (stored) html.setAttribute('data-theme', stored);
    } catch (e) {}
  }

  // 统一判定：是否算"窄屏"（决定侧栏要不要收起）
  // - max-width: 768px → 是
  // - 触摸设备 + max-width: 1024px → 是（覆盖手机横屏 / 平板）
  function isNarrowViewport() {
    if (window.matchMedia('(max-width: 768px)').matches) return true;
    const isTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
    if (isTouch && window.matchMedia('(max-width: 1024px)').matches) return true;
    return false;
  }

  // 挂到 window.fw，供其他模块使用
  window.fw = window.fw || {};
  window.fw.isNarrowViewport = isNarrowViewport;

  const narrow = isNarrowViewport();
  const forceExpand = html.hasAttribute('data-force-expand-sidebar');

  if (narrow) {
    html.classList.add('sidebar-collapsed');
  } else if (forceExpand) {
    html.classList.remove('sidebar-collapsed');
  } else {
    let sc = null;
    try { sc = localStorage.getItem('sidebarCollapsed'); } catch (e) {}
    if (sc === null) sc = 'true';
    if (sc === 'true') html.classList.add('sidebar-collapsed');
  }
})();