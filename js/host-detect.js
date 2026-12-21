// 宿主探测：判断当前页面是不是被桌面应用打开的
//
// 为什么需要它：资源包存在用户本地机器上，只有应用能提供。站点必须
// 在"这是应用"时才去拉本地服务，否则普通浏览器用户会看到一堆失败请求。
//
// 判定依据是 URL 上的 ?__fw_host=<端口>：应用打开维基页面时会带上它。
// 普通浏览器不会有这个参数，所以第一道就过不去，连请求都不发。
//
// 为什么不用"是否回环地址"来判断：维基视图加载的是线上域名
// （https://facesworld.gn0.cc），页面本身不在回环上。用回环判断永远不会
// 命中。真正能说明"这是应用"的只有应用自己加的参数。
//
// 拿到参数后还要验一次响应体：127.0.0.1 上可能跑着别人的程序，只有返回
// { host: 'app' } 才是我们的服务。
//
// 这个文件必须在 resourcepacks.js 之前加载。

(function () {
  'use strict';

  const PORT_KEY = 'fw:hostPort';
  const TOKEN_KEY = 'fw:hostToken';
  const CACHE_KEY = 'fw:hostPortVerified';

  // ============================================================
  // 端口与令牌发现
  // ============================================================

  function validPort(n) {
    return Number.isInteger(n) && n > 0 && n < 65536;
  }

  function readParam(name) {
    try {
      return new URLSearchParams(location.search).get(name);
    } catch (e) {
      return null;
    }
  }

  function readStore(key) {
    try {
      return sessionStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  function writeStore(key, value) {
    try {
      sessionStorage.setItem(key, value);
    } catch (e) {
      // 隐私模式禁用 storage：只是没法跨页记住，不影响本页
    }
  }

  /**
   * 从几个来源里找应用端口。
   *
   * 顺序：URL 参数 → sessionStorage。
   *
   * sessionStorage 是为了让应用内的同源跳转（点站内链接换页）也带上端口：
   * 换页后 URL 参数就没了，但 sessionStorage 还在。这样只在第一次落地时
   * 需要参数。
   */
  function detectPort() {
    const raw = readParam('__fw_host');
    if (raw && /^\d{2,5}$/.test(raw)) {
      const port = parseInt(raw, 10);
      if (validPort(port)) {
        writeStore(PORT_KEY, String(port));
        return port;
      }
    }

    const saved = readStore(PORT_KEY);
    if (saved && /^\d{2,5}$/.test(saved)) {
      const port = parseInt(saved, 10);
      if (validPort(port)) return port;
    }

    return null;
  }

  /**
   * 访问令牌。本地服务用它是为了确认"请求来自应用内部"，
   * 而不是本机某个随便的程序或网页发的盲 CSRF。
   *
   * 只从 URL 参数或 sessionStorage 取，不接受外部传入。
   */
  function detectToken() {
    const raw = readParam('__fw_token');
    if (raw && /^[a-f0-9]{16,128}$/i.test(raw)) {
      writeStore(TOKEN_KEY, raw);
      return raw;
    }
    const saved = readStore(TOKEN_KEY);
    if (saved && /^[a-f0-9]{16,128}$/i.test(saved)) return saved;
    return null;
  }

  /** 给 URL 追加令牌参数（用于 &lt;link&gt;/&lt;script&gt; 这类不能带头的请求） */
  function withToken(url) {
    const token = detectToken();
    if (!token) return url;
    return url + (url.indexOf('?') === -1 ? '?' : '&') + '__fw_token=' + encodeURIComponent(token);
  }

  // ============================================================
  // 探测
  // ============================================================

  let cached = null;
  let inflight = null;

  const NONE = {
    isApp: false,
    port: null,
    packsBase: '',
    manifest: null,
    version: null,
  };

  /**
   * 探测宿主。返回 Promise<{ isApp, port, packsBase, manifest }>。
   *
   * 结果缓存到 sessionStorage 之外的模块变量里：同一页面生命周期内只探一次。
   * 不做跨页面缓存——应用可能已经退出，下一个页面应重新判定。
   */
  async function probeAsync() {
    if (cached) return cached;
    if (inflight) return inflight;

    inflight = (async function () {
      const port = detectPort();
      if (!port) {
        cached = NONE;
        return NONE;
      }

      const token = detectToken();
      if (!token) {
        // 有端口没令牌：说明参数不完整（或来自旧版本链接）。
        // 不尝试"无令牌访问"——那正是要堵住的口子。
        cached = NONE;
        return NONE;
      }

      const base = 'http://127.0.0.1:' + port;

      // 回环上可能跑着别的程序，也可能是应用已经退出。加超时，避免
      // 页面因为一个死端口等在那里。
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = ctrl
        ? setTimeout(function () {
            ctrl.abort();
          }, 900)
        : null;

      try {
        const res = await fetch(withToken(base + '/__packs.json'), {
          cache: 'no-store',
          credentials: 'omit',
          signal: ctrl ? ctrl.signal : undefined,
        });
        if (timer) clearTimeout(timer);

        if (!res.ok) {
          cached = NONE;
          return NONE;
        }

        const data = await res.json();
        // host 字段是应用自己的标记，缺了就不是我们的服务
        if (!data || data.host !== 'app') {
          cached = NONE;
          return NONE;
        }

        cached = {
          isApp: true,
          port: port,
          packsBase: base,
          manifest: data,
          // 桌面应用版本号（1.1.0 起随资源包清单一起上报）；旧版应用没有该字段时为 null
          version: typeof data.version === 'string' && data.version ? data.version : null,
        };
        try {
          sessionStorage.setItem(CACHE_KEY, '1');
        } catch (e) {}
        return cached;
      } catch (e) {
        if (timer) clearTimeout(timer);
        cached = NONE;
        return NONE;
      }
    })();

    try {
      return await inflight;
    } finally {
      inflight = null;
    }
  }

  /**
   * 同步版本，只给"必须同步判断"的地方用。
   *
   * 在探测完成前一律返回 isApp: false —— 宁可晚一个 tick 生效，也不要
   * 在浏览器里误判成应用、去改动普通访客看到的页面。
   */
  function probe() {
    if (cached) return cached;
    probeAsync();
    return Object.assign({}, NONE, { pending: true });
  }

  // ============================================================
  // 版本比较（供「设置 → 应用设置」判断是否显示更新设置）
  // ============================================================

  /**
   * 把形如 `1.1.0`、`1.1.0-alpha`、`v2.0.0-rc.1` 的版本串解析成
   * { major, minor, patch, pre: [...] }。只接受 数字.数字.数字[-后缀]；解析失败返回 null。
   */
  function parseVersion(raw) {
    if (typeof raw !== 'string') return null;
    let s = raw.trim();
    if (!s) return null;
    if (s.charAt(0) === 'v' || s.charAt(0) === 'V') s = s.slice(1);
    // 去掉构建元数据 +xxx
    const plus = s.indexOf('+');
    if (plus !== -1) s = s.slice(0, plus);
    let core = s;
    let preStr = '';
    const dash = s.indexOf('-');
    if (dash !== -1) {
      core = s.slice(0, dash);
      preStr = s.slice(dash + 1);
    }
    const parts = core.split('.');
    if (parts.length !== 3) return null;
    const nums = [];
    for (let i = 0; i < 3; i++) {
      if (!/^\d+$/.test(parts[i])) return null;
      const n = Number(parts[i]);
      if (!Number.isSafeInteger(n)) return null;
      nums.push(n);
    }
    const pre = [];
    if (dash !== -1) {
      if (!preStr) return null;
      const idents = preStr.split('.');
      for (let i = 0; i < idents.length; i++) {
        const id = idents[i];
        if (!id || !/^[0-9A-Za-z-]+$/.test(id)) return null;
        if (/^\d+$/.test(id)) pre.push({ num: Number(id) });
        else pre.push({ str: id.toLowerCase() });
      }
    }
    return { major: nums[0], minor: nums[1], patch: nums[2], pre: pre };
  }

  /** 语义化版本比较：返回负数 / 0 / 正数。无法解析的按最小处理。 */
  function compareVersions(a, b) {
    const pa = typeof a === 'string' ? parseVersion(a) : a;
    const pb = typeof b === 'string' ? parseVersion(b) : b;
    if (!pa && !pb) return 0;
    if (!pa) return -1;
    if (!pb) return 1;
    if (pa.major !== pb.major) return pa.major - pb.major;
    if (pa.minor !== pb.minor) return pa.minor - pb.minor;
    if (pa.patch !== pb.patch) return pa.patch - pb.patch;
    // 正式版 > 预发布
    const aPre = pa.pre.length > 0;
    const bPre = pb.pre.length > 0;
    if (aPre !== bPre) return aPre ? -1 : 1;
    if (!aPre) return 0;
    const len = Math.min(pa.pre.length, pb.pre.length);
    for (let i = 0; i < len; i++) {
      const x = pa.pre[i];
      const y = pb.pre[i];
      if (x.num !== undefined && y.num !== undefined) {
        if (x.num !== y.num) return x.num - y.num;
      } else if (x.num !== undefined) {
        return -1; // 数字标识低于字母标识
      } else if (y.num !== undefined) {
        return 1;
      } else if (x.str !== y.str) {
        return x.str < y.str ? -1 : 1;
      }
    }
    return pa.pre.length - pb.pre.length;
  }

  /** version >= minimum（两者都是字符串）。解析失败返回 false。 */
  function isVersionAtLeast(version, minimum) {
    const a = parseVersion(version);
    const b = parseVersion(minimum);
    if (!a || !b) return false;
    return compareVersions(a, b) >= 0;
  }

  window.fwHost = {
    probe: probe,
    probeAsync: probeAsync,
    detectPort: detectPort,
    detectToken: detectToken,
    withToken: withToken,
    parseVersion: parseVersion,
    compareVersions: compareVersions,
    isVersionAtLeast: isVersionAtLeast,
  };
})();
