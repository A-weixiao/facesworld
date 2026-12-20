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

  // 首屏闸门：等已启用的样式插件 CSS 挂上 <head> 后再显示页面，
  // 避免页面先按默认样式画一遍、随后被插件样式覆盖。
  const pluginsTask = fetch('/api/downloads/active', { credentials: 'same-origin' })
    .then((r) => r.json())
    .then((data) => {
      if (!data || !Array.isArray(data.plugins)) return;

      const plugins = data.plugins;

      // 用户选定的「样式插件」（个人主页 → 偏好设置 → 样式选择）。
      //
      // 只是给这个插件打一个标记，不改变"已启用就注入"的既有行为：
      //   · 所有已启用的 CSS 插件照常注入（用户可能同时用多个）
      //   · 被选中的那个额外加 data-style-active，供样式本身判断
      //     "我是不是当前生效的那个"，做条件渲染
      //
      // 之所以不在这里额外插一次 <link>：同一个文件插两次会让浏览器
      // 请求两次，且优先级难控。已有的一次注入足够。
      let selectedId = '';
      try {
        selectedId = (window.fw && window.fw.stylePluginId) || '';
      } catch (e) {}

      plugins.forEach((p) => {
        if (!p.main_file_url) return;
        // 目前仅支持 CSS 注入
        if (p.main_file_url.endsWith('.css')) {
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = p.main_file_url;
          link.setAttribute('data-plugin-id', p.id);
          if (selectedId && String(p.id) === String(selectedId)) {
            link.setAttribute('data-style-active', '1');
          }
          document.head.appendChild(link);
        }
      });
    })
    .catch(() => {});
  if (window.fw && typeof window.fw.bootTask === 'function') {
    window.fw.bootTask(pluginsTask);
  }
})();
