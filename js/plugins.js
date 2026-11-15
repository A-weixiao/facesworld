// 站内插件加载器
// 依赖：fw.ui
(function () {
  'use strict';

  // 安全熔断：如果 URL 带有 ?disable_plugins=1，直接跳过所有插件加载
  // 用于某个插件导致页面完全不可用时，用户或管理员紧急脱困
  if (location.search.indexOf('disable_plugins=1') !== -1) {
    console.warn('[plugins] 插件加载已被安全熔断，当前处于纯净模式');
    return;
  }

  fetch('/api/downloads/active', { credentials: 'same-origin' })
    .then((r) => r.json())
    .then((data) => {
      if (!data || !Array.isArray(data.plugins)) return;
      data.plugins.forEach((p) => {
        if (!p.main_file_url) return;
        // 目前仅支持 CSS 注入
        if (p.main_file_url.endsWith('.css')) {
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = p.main_file_url;
          link.setAttribute('data-plugin-id', p.id);
          document.head.appendChild(link);
        }
      });
    })
    .catch(() => {});
})();
