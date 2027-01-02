// 前端模块统一加载入口
// 依赖：无
//
// 使用方式：
//   在 HTML 底部写一行：
//     <script src="/js/boot.js"></script>                  默认 base 预设
//     <script src="/js/boot.js" data-preset="page"></script>
//
// 预设列表见下方 PRESETS。新增模块时只需在对应预设数组中追加一行。
//
// 加载机制：
//   使用 document.write 同步插入 script 标签。document.write 在当前
//   script 执行期间的解析阶段调用时，插入的脚本会按顺序同步加载执行。
//   因此 boot.js 之后的内联脚本可以访问前面模块挂载的全局对象。
//
//   不使用异步加载的原因：内联脚本依赖 fw.ui 等全局对象同步可用。
//   异步加载需要把内联脚本包裹进 then()，改动面较大。
//
// 注意：本文件必须同步引用，不得加 async 或 defer 属性。加 async 会
// 导致 document.write 失效。

(function () {
  'use strict';

  // ============================================================
  // 基础模块
  // ============================================================
  //
  // 所有页面共用。加载顺序即依赖顺序：
  //   core.js        定义 window.fw
  //   layout-sites.js  定义 window.fwSites
  //   layout.js      依赖 fw.esc / fw.isNarrowViewport / fwSites
  //   content.js     独立
  //   account.js     依赖 fw.esc

  const BASE = [
    '/js/config.js',
    '/js/core.js',
    '/js/user-content.js',
    '/js/layout-sites.js',
    '/js/layout.js',
    '/js/content.js',
    '/js/account.js',
    // 自定义颜色主题必须在每个页面加载，否则只在个人主页生效。
    // 它自行判断 enabled 与板式优先级，未启用时不做任何事。
    // color-luma.js 提供灰度基准表，必须排在 custom-color.js 之前。
    // 取色器（color-picker.js）只有设置界面用得到，不放在这里。
    '/js/color-luma.js',
    '/js/custom-color.js',
    // 邮箱可用性校验：登录弹窗与个人主页的添加邮箱表单共用
    '/js/email-check.js',
    '/js/plugins.js',
    // 资源包：host-detect 判定"是否在桌面应用中"，resourcepacks 据此
    // 加载本地包。前者必须排在后者前面；两者在普通浏览器里都不做事。
    '/js/host-detect.js',
    '/js/resourcepacks.js',
    '/js/navigation.js',
  ];

  // ============================================================
  // 页面底部工具卡片的子模块
  // ============================================================
  //
  // 顺序固定：主入口先执行并完成 fetch，子模块依次注册到
  // window.fw.pageActions。fetch 返回时调用各子模块的 register。

  const PAGE_ACTIONS = [
    '/js/page-actions.js',
    '/js/page-actions/author.js',
    '/js/page-actions/source.js',
    '/js/page-actions/editor.js',
    '/js/page-actions/rating.js',
    '/js/page-actions/tags.js',
    '/js/page-actions/rename.js',
    '/js/page-actions/history.js',
    '/js/fw-events.js',
  ];

  // ============================================================
  // 用户主页的交互模块
  // ============================================================
  //
  // 拆分前只有一个 2188 行的 user-page.js。现在按面板拆成独立文件，
  // 本数组的顺序就是协议：
  //   context.js  定义 fw.userPage（ctx / el / register），必须最先
  //   其余模块    各自 register 一个 bind，加载时只登记不执行
  //   user-page.js 入口，最后加载并按序调用各 bind
  //
  // 模块之间没有加载期依赖（都只依赖 context.js），所以中间几个的
  // 相对顺序可以随便排；但 user-page.js 必须在最后。

  const USER_PAGE = [
    '/js/user-page/context.js',
    '/js/user-page/follow.js',
    '/js/user-page/tabs.js',
    '/js/user-page/messages.js',
    '/js/user-page/settings/profile.js',
    '/js/user-page/settings/appearance.js',
    '/js/user-page/settings/account.js',
    '/js/user-page/settings/notify.js',
    '/js/user-page/settings/site.js',
    '/js/user-page/settings/app.js',
    '/js/user-page/settings/index.js',
    '/js/user-page/admin/warn.js',
    '/js/user-page/admin/punish.js',
    '/js/user-page/admin/roles.js',
    '/js/user-page/admin/index.js',
    '/js/user-page.js',
  ];

  // ============================================================
  // 预设
  // ============================================================

  const PRESETS = {
    // 仅基础模块。不含工具卡片。适用于不需要评分、评论等交互的页面。
    base: BASE,

    // 绝大多数页面的默认预设。含工具卡片。
    page: BASE.concat(PAGE_ACTIONS),

    // 总览列表页。额外加载 list-page.js。
    'page-list': BASE.concat(PAGE_ACTIONS, ['/js/list-page.js']),

    // 主站首页。额外加载 spa.js。
    'page-spa': BASE.concat(PAGE_ACTIONS, ['/js/spa.js']),

    // 评论区。额外加载 Markdown 渲染依赖。
    forum: BASE.concat(['/js/vendor/marked.min.js', '/js/vendor/purify.min.js']),

    // 用户主页。额外加载用户页面的各面板模块。
    user: BASE.concat(USER_PAGE),

    // 沙盒站主页。额外加载新建表单逻辑。
    'sandbox-home': BASE.concat(PAGE_ACTIONS, [
      '/js/sandbox-home.js',
      '/js/vendor/marked.min.js',
      '/js/vendor/purify.min.js',
    ]),

    // 沙盒站草稿列表。额外加载草稿列表逻辑。
    sandbox: BASE.concat(PAGE_ACTIONS, ['/js/sandbox.js']),
  };

  // ============================================================
  // 读取预设
  // ============================================================

  // currentScript 在现代浏览器中返回当前执行中的 script 元素。
  // 旧浏览器无此属性时回退至最后一个 script 标签——boot.js 执行时
  // 它通常即为最后一个。
  let script = document.currentScript;
  if (!script) {
    const scripts = document.getElementsByTagName('script');
    script = scripts[scripts.length - 1];
  }

  const preset = (script && script.getAttribute('data-preset')) || 'base';
  let modules = PRESETS[preset];

  if (!modules) {
    // 未知预设名：回退至 base 并打印警告，避免页面空白
    console.warn('[boot] 未知预设 "' + preset + '"，使用 base');
    modules = PRESETS.base;
  }

  // ============================================================
  // 版本参数：跟随 boot.js 自己的查询串
  // ============================================================
  //
  // 页面写成 /js/boot.js?v=<版本号> 时，下面注入的每个模块都带上同一个
  // 查询串。静态资源的缓存策略允许浏览器先返回旧副本再后台更新
  // （stale-while-revalidate），如果页面已经是新版、某个模块却还是旧版，
  // 就会出现「导航点了没选中色、也没有滑动动画」这类假故障——旧版 spa.js
  // 不认新版 HTML 里的指示条。带版本号后换版只改页面引用的一处，浏览器
  // 必然按新 URL 取整套模块。
  let versionQuery = '';
  try {
    const src = (script && script.src) || '';
    const q = src.indexOf('?');
    if (q !== -1) versionQuery = src.slice(q + 1);
  } catch (e) {
    versionQuery = '';
  }

  // ============================================================
  // 同步插入
  // ============================================================

  // 先加载公共模块和导航运行时。导航运行时随后会为本页的路由模块
  // 建立独立生命周期，避免软切换后旧页面的全局监听器继续运行。
  for (let i = 0; i < BASE.length; i++) {
    const sep = BASE[i].indexOf('?') === -1 ? '?' : '&';
    const suffix = versionQuery ? sep + versionQuery : '';
    document.write('<script src="' + BASE[i] + suffix + '"><\/script>');
  }

  const routePresets = {};
  Object.keys(PRESETS).forEach(function (name) {
    routePresets[name] = PRESETS[name].slice(BASE.length);
  });
  document.write(
    '<script>window.fw.navigation.configure(' +
      JSON.stringify(routePresets) +
      ');window.fw.navigation.beginInitialRoute();<\/script>',
  );

  const routeModules = modules.slice(BASE.length);
  for (let i = 0; i < routeModules.length; i++) {
    const sep = routeModules[i].indexOf('?') === -1 ? '?' : '&';
    const suffix = versionQuery ? sep + versionQuery : '';
    document.write('<script src="' + routeModules[i] + suffix + '"><\/script>');
  }

  // 页面模板中 boot.js 后面的内联脚本也属于当前路由。等解析器执行完它们
  // 后再关闭首屏路由的监听器捕获。
  document.write(
    '<script>window.fw.navigation.endInitialRoute();<\/script>',
  );
})();
