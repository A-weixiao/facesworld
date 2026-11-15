// 主题与侧栏的同步初始化
// 依赖：无
// 加载位置：<head> 内，在 common.css 之前
// 执行时机：同步执行，不等待 DOMContentLoaded
//
// 目的：消除主题闪烁（FOUC）与侧栏动画闪烁（FOUG）。
//
// 本文件挂载 window.fw.isNarrowViewport。该函数供 layout.js 与
// 其他前端模块统一判定窄屏。

(function () {
  const html = document.documentElement;

  // ============================================================
  // 主题
  // ============================================================
  //
  // 仅当 data-theme 为 dark 或 light（或未设置）时，使用 localStorage
  // 中的偏好覆盖。data-theme 为其他值（如 moonlight）时视为特殊板式，
  // 主题固定，不读取偏好。
  const t = html.getAttribute('data-theme');
  if (!t || t === 'dark' || t === 'light') {
    try {
      const stored = localStorage.getItem('theme');
      if (stored) html.setAttribute('data-theme', stored);
    } catch (e) {}
  }

  // ============================================================
  // 窄屏判定
  // ============================================================
  //
  // 判定规则：
  //   视口宽度不超过 768px 视为窄屏。
  //   触摸设备且视口宽度不超过 1024px 也视为窄屏，覆盖手机横屏与
  //   平板场景。
  //
  // 结果挂载至 window.fw.isNarrowViewport，供其他模块复用。
  function isNarrowViewport() {
    if (window.matchMedia('(max-width: 768px)').matches) return true;
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (isTouch && window.matchMedia('(max-width: 1024px)').matches) return true;
    return false;
  }

  window.fw = window.fw || {};
  window.fw.isNarrowViewport = isNarrowViewport;

  // ============================================================
  // 侧栏初始状态
  // ============================================================
  //
  // 优先级：
  //   窄屏                      强制折叠
  //   data-force-expand-sidebar 强制展开
  //   其他                      读取 localStorage 中的偏好；
  //                             未设置时默认折叠
  const narrow = isNarrowViewport();
  const forceExpand = html.hasAttribute('data-force-expand-sidebar');

  if (narrow) {
    html.classList.add('sidebar-collapsed');
  } else if (forceExpand) {
    html.classList.remove('sidebar-collapsed');
  } else {
    let sc = null;
    try {
      sc = localStorage.getItem('sidebarCollapsed');
    } catch (e) {}
    if (sc === null) sc = 'true';
    if (sc === 'true') html.classList.add('sidebar-collapsed');
  }
})();
