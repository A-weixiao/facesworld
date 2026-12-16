// 用户页面：共享上下文
//
// ── 为什么拆 ─────────────────────────────────────────────────
//
// 拆分前 js/user-page.js 是 2188 行的单文件，一个外层 IIFE 里塞了
// 五个面板：关注、Tab、消息、设置、管理。问题是：
//   · 改一个面板要在两千行里找
//   · 设置面板一段就 1226 行，占了一半以上
//   · 无法单独验证，所有段共享一个函数作用域，边界全靠人记
//
// 现在按功能域拆成独立文件，共享一个 ctx 对象。ctx 的字段就是原来
// 那些外层 IIFE 的模块级变量 —— 拆分不改变行为，只改变"东西放在哪"。
//
// ── 模块划分 ─────────────────────────────────────────────────
//
//   context.js            本文件：共享状态 + el()
//   follow.js             关注按钮
//   tabs.js               Tab 切换
//   messages.js           消息面板（仅本人）
//   settings/index.js     设置面板门面：按顺序调度下面五个
//   settings/profile.js   头像、简介、用户名与密码、输入型弹窗
//   settings/appearance.js 明暗主题、自定义颜色、样式插件、缩进、框架
//   settings/account.js   邮箱管理、退出登录、注销账号
//   settings/notify.js    消息通知偏好
//   settings/site.js      重建反链（仅站长）
//   admin/index.js        管理面板门面
//   admin/warn.js         警告弹窗 + 警告记录
//   admin/punish.js       禁言 / 封禁
//   admin/roles.js        身份切换、信任状态、接替站长
//
// 每个模块导出 bind(ctx)，由 user-page.js 按原顺序调用。
//
// ── ctx 的契约 ───────────────────────────────────────────────
//
// 各模块的 bind(ctx) 里第一件事就是把这几个字段解构成本地名字，
// 之后函数体与拆分前完全一致，不需要改任何调用点。
//
// 注意 tabSize 是**可变**共享状态：设置面板改缩进偏好后要写回 ctx，
// 不能解构成局部 let —— 那样写的是副本，别处读到的还是旧值。

(function () {
  'use strict';

  const fw = window.fw || {};
  const data = fw.userPageData || {};

  /**
   * 共享上下文。
   *
   * 字段分三类：
   *   1. 身份判定（isSelf / isOwnerViewing / isAdminViewing）—— 决定绑哪些面板
   *   2. 目标标识（username / targetUserId）—— 决定操作谁
   *   3. 可写偏好（tabSize）—— 设置面板会改它
   */
  const ctx = {
    // 站点公共层
    fw: fw,
    data: data,

    // 身份判定。由服务端渲染时注入，前端不自算 —— 角色信息在
    // fw.userPageData 里已经是权威值，重新推导只会引入不一致。
    isSelf: !!data.isSelf,
    isOwnerViewing: !!data.isOwnerViewing,
    isAdminViewing: !!data.isAdminViewing,

    // 目标用户
    username: data.username || '',
    targetUserId: data.userId,

    // Tab 缩进偏好。设置面板会改写，所以要挂在 ctx 上而不是模块局部。
    tabSize: data.tabSize || 2,
  };

  /** 按 id 取元素的简写。全文件用了几百次，保持这个名字。 */
  function el(id) {
    return document.getElementById(id);
  }

  ctx.el = el;

  // 注册表。各模块把自己的 bind 挂进来，user-page.js 负责按序调用。
  window.fw = window.fw || {};
  window.fw.userPage = window.fw.userPage || {};
  window.fw.userPage.ctx = ctx;
  window.fw.userPage.el = el;

  /**
   * 注册一个面板。
   *
   * 只登记不执行 —— 执行顺序由 user-page.js 决定，与拆分前一致。
   * 这样即使某个模块文件因为网络问题没加载上，也只是那个面板不工作，
   * 不会连累其它面板（拆分前一处语法错误整页交互全死）。
   */
  window.fw.userPage.panels = window.fw.userPage.panels || {};
  window.fw.userPage.register = function (name, bind) {
    window.fw.userPage.panels[name] = bind;
  };
})();
