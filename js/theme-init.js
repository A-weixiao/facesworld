// 主题与侧栏的同步初始化
// 依赖：无
// 加载位置：<head> 内，在 common.css 之前
// 执行时机：同步执行，不等待 DOMContentLoaded
//
// 目的：消除主题闪烁（FOUC）与侧栏动画闪烁（FOUG）。
//       同时负责「首屏渲染闸门」：在 boot 脚本全部同步执行完、首屏异步
//       数据（账号区 / 角色 / 引用授权 / 工具卡片 / 页面自己的列表）都
//       到齐之前，先不给页面做首次绘制，避免内容到位后整体跳一下。
//
// 本文件挂载 window.fw.isNarrowViewport。该函数供 layout.js 与
// 其他前端模块统一判定窄屏。

(function () {
  const html = document.documentElement;

  // ============================================================
  // 首屏渲染闸门（foug）
  // ============================================================
  //
  // 页面在 <head> 里先给 <html> 加 .fw-booting，common.css 据此把
  // 视觉隐藏（visibility:hidden，保留布局、背景与滚动条占位），
  // 等 boot 模块执行完、document 解析完、首屏异步任务登记完，
  // 由 core.js 的 window.fw.bootReady() 统一放行。
  //
  // 这里只加类，不做任何 DOM 查询（此时 <body> 还没解析）。
  // 如果本脚本被缓存导致没执行，页面只是没有闸门、按旧行为显示，
  // 不会永久空白。兜底放行也写在 core.js 里（超时 / load 后）。
  html.classList.add('fw-booting');
  // 兜底：核心脚本没加载上或初始化异常时，最多 6 秒后强制放行，
  // 不让页面永久空白。
  setTimeout(function () {
    if (html.classList.contains('fw-booting')) {
      html.classList.remove('fw-booting');
      html.classList.add('fw-ready');
    }
  }, 6000);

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
