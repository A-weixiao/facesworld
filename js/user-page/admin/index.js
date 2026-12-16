// 用户页面：管理面板（门面）
//
// 仅管理员 / 站长查看他人时绑定，按角色显示不同操作：
//   管理员与站长    警告、禁言、封禁
//   仅站长          任命 / 撤销管理员、信任 / 取消信任、接替站长
//
// 角色可见性由服务端渲染决定（按钮在不在页面里），本模块不重复判断。

(function () {
  'use strict';

  const ORDER = ['admin.warn', 'admin.punish', 'admin.roles'];

  window.fw.userPage.register('admin', function (ctx) {
    for (let i = 0; i < ORDER.length; i++) {
      const bind = window.fw.userPage.panels[ORDER[i]];
      if (typeof bind === 'function') bind(ctx);
    }
  });
})();
