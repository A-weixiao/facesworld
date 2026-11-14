// 站点配置
// 依赖：无
// 导出：window.fwSites
//
// 新增子站流程：
//   1. 本文件追加一条
//   2. functions/_middleware.js 的 SUB_SITES 追加一条
//   3. DNS 服务商处添加 CNAME
//   4. Cloudflare Pages 添加自定义域名
//   5. Cloudflare 环境变量（如用到）
//
// 加载方式：
//   主站页面  可不引（layout.js 内置主站兜底）
//   子站页面  必须在 layout.js 之前引入
//
// 字段说明：
//   host    站点绝对地址，用于跨站链接与站内识别
//   header  头部默认值
//             null   使用 Face's World 默认
//             image  'none' 不显示；'/xxx.png' 自定义；不写用 CSS 默认
//   sidebar 侧栏 HTML
//   footer  页脚 HTML；null 使用默认

(function () {
  'use strict';

  window.fwSites = {

    // ---------- 主站 ----------
    main: {
      host: 'https://facesworld.gn0.cc',

      header: null,

      sidebar: `
        <div class="sidebar-section">
          <div class="section-title">站点导航</div>
          <ul data-grid="6">
            <li data-span="3"><a data-host="main" data-path="/" href="#">主站</a></li>
            <li data-span="3"><a data-host="sandbox" data-path="/" href="#">沙盒站</a></li>
            <li data-span="3"><a data-host="admin" data-path="/" href="#">职员站</a></li>
            <li data-span="3"><a data-host="other" data-path="/" href="#">其他站点</a></li>
          </ul>
        </div>
        <div class="sidebar-section">
          <div class="section-title">社区</div>
          <ul data-grid="6">
            <li data-span="6"><a href="/rules">站规</a></li>
            <li data-span="6"><a href="/admin-guide">管理员守则</a></li>
          </ul>
        </div>
        <div class="sidebar-section" data-cols="2">
          <div class="section-title">页面</div>
          <ul data-grid="6">
            <li data-span="3"><a href="/regions">区域</a></li>
            <li data-span="3"><a href="/random-region">随机区域</a></li>
            <li data-span="3"><a href="/entities">生物</a></li>
            <li data-span="3"><a href="/random-entity">随机生物</a></li>
            <li data-span="3"><a href="/objects">物品</a></li>
            <li data-span="3"><a href="/random-object">随机物品</a></li>
            <li data-span="3"><a href="/events">事件</a></li>
            <li data-span="3"><a href="/random-event">随机事件</a></li>
            <li data-span="3"><a href="/themes">板式</a></li>
            <li data-span="3"><a href="/random-theme">随机板式</a></li>
            <li data-span="3"><a href="/old-hub">旧页面</a></li>
            <li data-span="3"><a href="/trimmed-hub">保留页</a></li>
          </ul>
        </div>
        <div class="sidebar-section">
          <div class="section-title">功能与管理</div>
          <ul data-grid="6">
            <li data-span="6"><a href="/search">页面搜索</a></li>
            <li data-span="6"><a href="/users">用户搜索</a></li>
            <li data-span="6"><a href="/review">审核页</a></li>
          </ul>
        </div>`,

      footer: null
    },

    // ---------- 沙盒站 ----------
    sandbox: {
      host: 'https://sandbox.facesworld.gn0.cc',

      header: {
        title: 'Face\'s World 沙盒站',
        subtitle: '千仞高塔，筑基于此',
        image: null
      },

      sidebar: `
        <div class="sidebar-section">
          <div class="section-title">站点导航</div>
          <ul data-grid="6">
            <li data-span="3"><a data-host="main" data-path="/" href="#">主站</a></li>
            <li data-span="3"><a data-host="sandbox" data-path="/" href="#">沙盒站</a></li>
            <li data-span="3"><a data-host="admin" data-path="/" href="#">职员站</a></li>
            <li data-span="3"><a data-host="other" data-path="/" href="#">其他站点</a></li>
          </ul>
        </div>
        <div class="sidebar-section">
          <div class="section-title">创作</div>
          <ul data-grid="6">
            <li data-span="6"><a href="/search">草稿搜索</a></li>
            <li data-span="6"><a href="/tutorial">创作者教程</a></li>
            <li data-span="6"><a href="/local--files">站内图片</a></li>
          </ul>
        </div>`,

      footer: null
    },

    // ---------- 下载站 ----------
    download: {
      host: 'https://download.facesworld.gn0.cc',

      header: {
        title: 'Face\'s World 下载站',
        subtitle: '万般利器，皆汇于斯',
        image: null
      },

      sidebar: `
        <div class="sidebar-section">
          <div class="section-title">站点导航</div>
          <ul data-grid="6">
            <li data-span="3"><a data-host="main" data-path="/" href="#">主站</a></li>
            <li data-span="3"><a data-host="sandbox" data-path="/" href="#">沙盒站</a></li>
            <li data-span="3"><a data-host="admin" data-path="/" href="#">职员站</a></li>
            <li data-span="3"><a data-host="other" data-path="/" href="#">其他站点</a></li>
          </ul>
        </div>
        <div class="sidebar-section">
          <div class="section-title">资源中心</div>
          <ul data-grid="6">
            <li data-span="6"><a href="/">全部资源</a></li>
            <li data-span="6"><a href="/upload.html">发布新资源</a></li>
          </ul>
        </div>
        <div class="sidebar-section">
          <div class="section-title">帮助与规范</div>
          <ul data-grid="6">
            <li data-span="6"><a href="/faq.html">常见问题</a></li>
            <li data-span="6"><a data-host="main" data-path="/" href="/privacy#版权投诉">版权投诉</a></li>
          </ul>
        </div>`,

      footer: null
    },

    // ---------- 职员站 ----------
    admin: {
      host: 'https://admin.facesworld.gn0.cc',
      header: {
        title: '职员站',
        subtitle: '维持世界的秩序',
        image: null
      },
      sidebar: `
        <div class="sidebar-section">
          <div class="section-title">站点导航</div>
          <ul data-grid="6">
            <li data-span="3"><a data-host="main" data-path="/" href="#">主站</a></li>
            <li data-span="3"><a data-host="sandbox" data-path="/" href="#">沙盒站</a></li>
            <li data-span="3"><a data-host="admin" data-path="/" href="#">职员站</a></li>
            <li data-span="3"><a data-host="other" data-path="/" href="#">其他站点</a></li>
          </ul>
        </div>
        <div class="sidebar-section">
          <div class="section-title">总览</div>
          <ul data-grid="6">
            <li data-span="6"><a href="/">仪表盘</a></li>
            <li data-span="6"><a href="/moderation.html">违规处理</a></li>
          </ul>
        </div>
        <div class="sidebar-section">
          <div class="section-title">审核工作台</div>
          <ul data-grid="6">
            <li data-span="6"><a href="/review-drafts.html">草稿审核</a></li>
            <li data-span="6"><a href="/review-images.html">图片审核</a></li>
            <li data-span="6"><a href="/review-tags.html">标签审核</a></li>
            <li data-span="6"><a href="/review-downloads.html">资源审核</a></li>
          </ul>
        </div>
        <div class="sidebar-section">
          <div class="section-title">人事与系统</div>
          <ul data-grid="6">
            <li data-span="6"><a href="/users.html">用户管理</a></li>
            <li data-span="6"><a href="/system.html">系统维护</a></li>
          </ul>
        </div>`,
      footer: null
    }
  };
})();