// 资源包加载器（站点侧）
//
// 资源包是用户从下载中心装的扩展，以 zip 形式落在桌面应用的
// resourcepacks 目录里。应用会把它解压出来，并通过自己的本地服务
// 暴露成 /__packs.json 与 /__packs/<id>/<文件>。
//
// 这个模块只在这些条件下做任何事：
//
//   1. 当前页面由桌面应用打开（window.fwHost.probe() 判定）
//   2. 清单里有 site 组的 css / js
//
// 也就是说：普通浏览器访问站点时，这个文件加载了但立刻返回，
// 不会发出任何请求，也不会影响任何现有页面。
//
// 为什么不在服务端注入：站点是纯静态托管，服务端不知道"这次访问来自
// 应用"。而包内容在用户本地机器上，天生只能由客户端拉。
//
// 安全边界：
//   - 只从 127.0.0.1 的回环服务取东西，不接受任意 URL
//   - CSS 用 <link>，JS 用 <script>，都在一个共享的经典脚本环境里跑
//   - 包里的 JS 与站点自己的脚本权限相同，所以资源包只能装信任来源的

(function () {
  'use strict';

  // 注意：这里刻意不检查 window.fw。
  //
  // fw 由 core.js 提供，而资源包与 core.js 没有任何依赖关系——包只是
  // 往 head 里插 CSS/JS。之前写了 `if (!fw) return`，结果在只引了本模块
  // 的页面里它会静默不干活（调试时极难发现）。真正的门槛是下面的宿主探测。

  // 同一页面只跑一次（SPA 切换可能重复引用）
  if (window.__fwResourcePacksRan) return;
  window.__fwResourcePacksRan = true;

  const host = window.fwHost;
  if (!host || typeof host.probeAsync !== 'function') return;

  /**
   * 应用本地服务的基地址（如 http://127.0.0.1:53211）。
   *
   * 声明在模块作用域而不是装载函数里：下面 loadCss / loadJs 要用它，
   * 而它们在 run() 之前就已定义。曾经把它留在 run() 内部，结果这里
   * 抛 ReferenceError，整个加载器静默失效。
   */
  let base = '';

  // ============================================================
  // 装载
  // ============================================================

  function loadCss(packId, rel) {
    return new Promise(function (resolve) {
      // 走 withToken：<link> 无法自定义请求头，令牌只能放查询参数
      const href = host.withToken(
        base + '/__packs/' + encodeURIComponent(packId) + '/' + encodePath(rel),
      );
      // 同一个文件只插一次
      if (document.querySelector('link[data-fw-pack="' + href + '"]')) {
        resolve({ href: href, ok: true, skipped: true });
        return;
      }

      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.setAttribute('data-fw-pack', href);
      link.onload = function () {
        resolve({ href: href, ok: true });
      };
      link.onerror = function () {
        resolve({ href: href, ok: false, reason: '加载失败' });
      };
      document.head.appendChild(link);
    });
  }

  function loadJs(packId, rel) {
    return new Promise(function (resolve) {
      const src = host.withToken(
        base + '/__packs/' + encodeURIComponent(packId) + '/' + encodePath(rel),
      );
      if (document.querySelector('script[data-fw-pack="' + src + '"]')) {
        resolve({ src: src, ok: true, skipped: true });
        return;
      }

      const script = document.createElement('script');
      script.src = src;
      script.setAttribute('data-fw-pack', src);
      // 包里的脚本可能想读到自己属于哪个包，给个约定好的全局
      script.setAttribute('data-fw-pack-id', packId);
      script.onload = function () {
        resolve({ src: src, ok: true });
      };
      script.onerror = function () {
        resolve({ src: src, ok: false, reason: '加载失败' });
      };
      document.head.appendChild(script);
    });
  }

  /** 路径分段编码，保留 / 作为分隔符 */
  function encodePath(rel) {
    return String(rel)
      .split('/')
      .map(function (seg) {
        return encodeURIComponent(seg);
      })
      .join('/');
  }

  // ============================================================
  // 主流程
  // ============================================================

  (async function run() {
    // 必须用异步探测。同步版在探测完成前一律返回 isApp: false，
    // 首页加载时探测几乎必然还没回来，用它就会永远"判定为不是应用"。
    const detected = await host.probeAsync();
    if (!detected || !detected.isApp) return;

    base = detected.packsBase;

    let manifest = detected.manifest;

    // 探测时已经拿过一份清单，直接用；没有的话再拉一次。
    if (!manifest) {
      try {
        const res = await fetch(host.withToken(base + '/__packs.json'), { cache: 'no-store' });
        if (!res.ok) return;
        manifest = await res.json();
      } catch (e) {
        // 应用在跑但服务没起来（或已退出）：静默跳过，页面照常
        return;
      }
    }

    const packs = Array.isArray(manifest && manifest.packs) ? manifest.packs : [];
    const usable = packs.filter(function (p) {
      return !p.error;
    });

    if (!usable.length) return;

    const report = {
      loaded: [],
      failed: [],
    };

    // 顺序装载：CSS 先于 JS。
    //
    // 包里的 JS 往往要读样式上的变量或改已经存在的元素，先有样式更符合
    // 直觉。包之间按清单顺序（即文件名顺序），保证可复现。
    for (const pack of usable) {
      const siteCss = (pack.site && Array.isArray(pack.site.css)) ? pack.site.css : [];
      const siteJs = (pack.site && Array.isArray(pack.site.js)) ? pack.site.js : [];

      let applied = false;

      for (const rel of siteCss) {
        const r = await loadCss(pack.id, rel);
        if (r.ok) applied = true;
        else report.failed.push({ pack: pack.id, file: rel, reason: r.reason });
      }

      for (const rel of siteJs) {
        const r = await loadJs(pack.id, rel);
        if (r.ok) applied = true;
        else report.failed.push({ pack: pack.id, file: rel, reason: r.reason });
      }

      if (applied) report.loaded.push(pack.id);
    }

    // 供"资源包"面板与调试读取
    window.fwResourcePacks = {
      host: manifest.host || 'app',
      all: packs,
      loaded: report.loaded,
      failed: report.failed,
    };

    // 让"设置 / 关于"这类页面能发现状态变化
    try {
      window.dispatchEvent(
        new CustomEvent('fw:packs-loaded', { detail: window.fwResourcePacks }),
      );
    } catch (e) {
      // 老浏览器没有 CustomEvent 构造器，忽略
    }

    if (report.failed.length) {
      console.warn('[resourcepacks] 部分文件加载失败：', report.failed);
    }
  })();
})();
