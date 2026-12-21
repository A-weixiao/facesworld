// 用户页面：设置面板（门面）
//
// 拆分前是一个 1226 行的 bindSettings()，占 user-page.js 一半以上。
// 现在按用户能感知的分组拆成五个模块，本文件只负责按固定顺序调用它们。
//
// 为什么顺序重要：外观模块要先校验 tabSize 再渲染下拉框，账号与资料
// 模块都碰同一批 DOM。这里保持与拆分前逐一对应的顺序，不重排。

(function () {
  'use strict';

  const ORDER = [
    'settings.profile',
    'settings.appearance',
    'settings.account',
    'settings.notify',
    'settings.site',
    'settings.app',
  ];

  window.fw.userPage.register('settings', function (ctx) {
    for (let i = 0; i < ORDER.length; i++) {
      const bind = window.fw.userPage.panels[ORDER[i]];
      // 某个子模块没加载上时跳过它，不让整个设置面板跟着失效。
      // 拆分前一处错误就整页交互全死，这里至少能保住其余部分。
      if (typeof bind === 'function') bind(ctx);
    }
  });
})();
