// 用户页面交互（入口）
//
// 拆分前是 2188 行的单文件，一个外层 IIFE 里塞了五个面板。现在按功能域
// 拆成 js/user-page/ 下的模块，本文件只做三件事：
//   1. 确认模块都加载了
//   2. 按原有顺序调用各面板的 bind(ctx)
//   3. 无
//
// ── 模块划分 ─────────────────────────────────────────────────
//
//   context.js            共享状态 + el()（必须先于其余模块加载）
//   follow.js             关注按钮（所有访客）
//   tabs.js               Tab 切换（所有访客）
//   messages.js           消息面板（仅本人）
//   settings/             设置面板（仅本人）
//     index.js            门面：按序调度下面五个
//     profile.js          头像、简介、用户名与密码
//     appearance.js       主题、自定义色、样式插件、缩进、框架
//     account.js          邮箱、退出登录、注销账号
//     notify.js           通知偏好
//     site.js             重建反链（仅站长）
//     app.js              应用设置（更新设置 / 最小化到托盘 / 开机自启）：仅桌面应用且版本 ≥ 1.1.0-alpha 时显示
//   admin/                管理面板（管理员 / 站长看他人）
//     index.js            门面
//     warn.js             警告与警告记录
//     punish.js           禁言 / 封禁
//     roles.js            信任状态、接替站长
//
// ── 依赖 ─────────────────────────────────────────────────────
//
// 站点公共层：fw.esc / fw.ui / fw.util / fw.getCurrentUser / fw.openAuth /
//             fw.displayName / fw.displayNameById / fw.rolesReady
// 数据源：window.fw.userPageData（由 functions/users/[uid].js 服务端注入）

(function () {
  'use strict';

  const api = window.fw && window.fw.userPage;
  if (!api || !api.ctx) {
    // context.js 没加载上。这种情况只可能发生在部署残缺时，
    // 打一行日志后安静返回 —— 页面结构本身还在，只是交互不可用。
    console.warn('[user-page] context.js 未加载，跳过全部面板');
    return;
  }

  const ctx = api.ctx;

  // 幂等保护：入口只执行一次。
  //
  // boot.js 的 user 预设已经包含本文件，页面模板不该再单独引它一遍
  // （曾经引过两次，结果面板绑两遍，点一次关注发两次请求）。这里留一道
  // 兜底，防止以后有人在模板里又加一行。
  if (api.booted) return;
  api.booted = true;

  // 把服务端注入的数据读进 ctx。
  //
  // 模板里 userPageData 的 <script> 排在 boot.js 之前，所以走到这里时
  // 数据一定已经就位。万一没有（模板被改错顺序），hydrate 会得到空对象，
  // 消息 / 设置 / 管理三个面板不会绑定 —— 这是静默失效，所以用一行
  // 警告把它暴露出来，别让它悄无声息。
  if (!(window.fw && window.fw.userPageData)) {
    console.warn('[user-page] 没有找到 fw.userPageData：面板将不会绑定。' +
      '检查页面是否把数据注入排在了 boot.js 之前。');
  }
  api.hydrate();

  // 绑定顺序与拆分前一致。三个可见性判断也照搬：
  // 只有本人能看消息与设置，只有管理/站长看他人时才挂管理面板。
  const BINDINGS = [
    ['follow', null],
    ['tabs', null],
    ['messages', ctx.isSelf],
    ['settings', ctx.isSelf],
    ['admin', (ctx.isOwnerViewing || ctx.isAdminViewing) && !ctx.isSelf],
  ];

  for (let i = 0; i < BINDINGS.length; i++) {
    const name = BINDINGS[i][0];
    const gate = BINDINGS[i][1];

    // gate 为 null 表示无条件绑定；否则必须是真值。
    if (gate !== null && !gate) continue;

    const bind = api.panels && api.panels[name];
    if (typeof bind !== 'function') {
      console.warn('[user-page] 面板未注册：' + name);
      continue;
    }

    try {
      bind(ctx);
    } catch (e) {
      // 单个面板出错不该拖垮其余面板。拆分前是共用一个作用域的，
      // 一处抛错后面的绑定全部不执行。
      console.error('[user-page] 面板初始化失败：' + name, e);
    }
  }
})();
