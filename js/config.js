// 前端全局配置
// 依赖：无
// 加载位置：boot.js 的第一个模块
//
// 换域名的操作清单：
//   1. 修改本文件的 mainHost、baseDomain、subHosts
//   2. 在 Cloudflare Pages 项目的环境变量中设置 BASE_DOMAIN
//   3. 在 Cloudflare 控制台为该域名配置 DNS 与证书
//   4. 在 Pages 的自定义域名中重新绑定
//
// 说明：前端能读本文件，后端不能读 JS 文件。后端的域名与合法 origin
// 通过环境变量控制，见 functions/_middleware.js。
//
// 本对象挂载至 window.FW_CONFIG，所有前端模块从该对象读取。

window.FW_CONFIG = {
  // 主站完整地址，不含尾斜杠
  mainHost: 'https://facesworld.gn0.cc',

  // 基础域名，不含协议与子域前缀
  // 用于从子站域名推导主站域名，以及拼接子站地址
  baseDomain: 'facesworld.gn0.cc',

  // 子站完整地址
  // 新增子站时在此追加一条，同时在以下位置同步追加：
  //   functions/_middleware.js 的 SUB_SITES
  //   js/layout-sites.js 的 window.fwSites
  subHosts: {
    sandbox: 'https://sandbox.facesworld.gn0.cc',
    download: 'https://download.facesworld.gn0.cc',
    admin: 'https://admin.facesworld.gn0.cc',
    other: 'https://other.facesworld.gn0.cc',
  },

  // 本地开发环境的地址
  // 本地调试时各子站使用不同的端口，运行时由 getDomain 读取
  localHosts: {
    default: 'http://localhost:8788',
    sandbox: 'http://localhost:8788',
    download: 'http://localhost:8789',
    admin: 'http://localhost:8788',
    other: 'http://localhost:8788',
  },

  // 申诉邮箱。用于封禁提示与站规中的联系方式。
  appealEmail: 'admin@facesworld.gn0.cc',
};
