// ============================================================
// 站点配置
//
// 加新站点：
//   1. 这里加一条
//   2. functions/_middleware.js 的 SITES 表加一条
//   3. HapDNS 加 CNAME
//   4. Cloudflare Pages 加自定义域名
//   5. Cloudflare 加环境变量（如果用到）
//
// 加载方式：
//   · 主站页面 —— 可不引（layout.js 内置主站兜底）
//   · 子站页面 —— 必须在 layout.js 之前引
//        <script src="/js/layout-sites.js"></script>
//        <script src="/js/layout.js"></script>
//
// 字段说明：
//   host     —— 站点绝对地址（用于跨站链接、识别当前站）
//   header   —— 头部默认值
//                null  → 走 Face's World 默认
//                image → 'none' 不显示；'/xxx.png' 自定义；不写用 CSS 默认
//   sidebar  —— 侧栏 HTML
//   footer   —— 页脚 HTML；null → 用默认
// ============================================================

(function () {
  'use strict';

  window.fwSites = {

    // ---------- 主站 ----------
    main: {
      host: 'https://facesworld.gn0.cc',

      header: null,   // 走 Face's World 默认

      sidebar: `
        <div class="sidebar-section">
          <div class="section-title">站点导航</div>
          <ul data-grid="6">
            <li data-span="3"><a href="/">主页</a></li>
            <li data-span="3"><a href="https://sandbox.facesworld.gn0.cc/">沙盒站</a></li>
            <li data-span="6"><a href="https://admin.facesworld.gn0.cc/">职员站</a></li>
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
        </div>
      `,

      footer: null   // 用默认
    },

    // ---------- 沙盒站 ----------
    sandbox: {
      host: 'https://sandbox.facesworld.gn0.cc',

      header: {
        title: '沙盒站',
        subtitle: '千仞高塔，筑基于此',
        image: null
      },

      sidebar: `
        <div class="sidebar-section">
          <div class="section-title">站点导航</div>
          <ul data-grid="6">
            <li data-span="3"><a href="https://facesworld.gn0.cc/">主页</a></li>
            <li data-span="3"><a href="/">沙盒站</a></li>
            <li data-span="6"><a href="https://admin.facesworld.gn0.cc/">职员站</a></li>
          </ul>
        </div>
        <div class="sidebar-section">
          <div class="section-title">创作</div>
          <ul data-grid="6">
            <li data-span="6"><a href="/search">草稿搜索</a></li>
            <li data-span="6"><a href="/tutorial">创作者教程</a></li>
            <li data-span="6"><a href="/local--files">站内图片</a></li>
          </ul>
        </div>
      `,

      footer: null
    }

    // ---------- 以后加站：复制上面任意一个结构，改内容 ----------
    // staff: {
    //   host: 'https://staff.facesworld.gn0.cc',
    //   header: { title: '职员站', subtitle: '内部专区', image: 'none' },
    //   sidebar: `
    //     <div class="sidebar-section">
    //       <div class="section-title">站点导航</div>
    //       <ul>
    //         <li><a href="https://facesworld.gn0.cc/">主页</a></li>
    //         <li><a href="/">职员站</a></li>
    //       </ul>
    //     </div>
    //   `,
    //   footer: null
    // }
  };
})();