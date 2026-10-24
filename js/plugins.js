// 站内插件加载器
// 依赖：fw.ui
(function () {
  'use strict';

  fetch('/api/downloads/active', { credentials: 'same-origin' })
    .then(r => r.json())
    .then(data => {
      if (!data || !Array.isArray(data.plugins)) return;
      data.plugins.forEach(p => {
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