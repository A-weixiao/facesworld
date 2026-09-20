/* ==============================================================
   common.js — Face's World 维基公共脚本加载器

   真正的代码已拆分到 /js/ 下的 6 个文件，按以下顺序同步加载：
     core.js          — 命名空间 + XSS 工具 + 弹窗 + fw.ui
     layout.js        — 布局注入 + 主题切换 + 侧栏折叠
     content.js       — 标签页 / 折叠块 + 随机跳转
     account.js       — 账号系统 + 角色缓存
     page-actions.js  — 页面底部工具卡片
     spa.js           — 首页 SPA（仅 start.html 生效）

   每个子文件仍是 IIFE，彼此通过 window.fw 通信。
   加载顺序不可改动——后一个文件依赖前一个挂载的全局。
   ============================================================== */
(function () {
  'use strict';
  var files = [
    '/js/core.js',
    '/js/layout.js',
    '/js/content.js',
    '/js/account.js',
    '/js/page-actions.js',
  ];
  var html = files.map(function (f) {
    return '<script src="' + f + '"><\/script>';
  }).join('');
  document.write(html);
})();