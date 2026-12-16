// 用户页面：Tab 切换
//
// 所有访客可切换。可见的 Tab 由服务端按访客身份决定，
// 本模块只处理切换交互，不做权限判断。

(function () {
  'use strict';

  window.fw.userPage.register('tabs', function (_ctx) {
  const tabs = document.querySelectorAll('.user-tab');
  const panes = document.querySelectorAll('.user-pane');
  tabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      const key = this.getAttribute('data-tab');
      tabs.forEach(function (t) {
        t.classList.remove('active');
      });
      this.classList.add('active');
      panes.forEach(function (p) {
        if (p.getAttribute('data-pane') === key) {
          p.hidden = false;
          p.classList.add('active');
        } else {
          p.hidden = true;
          p.classList.remove('active');
        }
      });
    });
  });
  });
})();
