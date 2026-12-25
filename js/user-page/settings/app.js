// 用户页面：设置面板 · 应用设置
//
// 只在桌面应用里显示（普通浏览器访问个人主页时整段隐藏，什么也不做）。
// 应用版本 >= 1.1.0-alpha（v1.1.0 的测试版起）时再显示：
//   · 更新设置：正式版 / 测试版
//       - 正式版（默认）：只接收正式版，比当前新就更新——修订号更新（如 1.1.0 → 1.1.1）
//         与版本号更新（如 1.1.0 → 1.2.0）都会收到；当前是预发布（如 1.2.0-beta）时，
//         同号正式版 1.2.0 也接收（转正）
//       - 测试版：只要有比当前更新的版本就更新（含 alpha / beta / rc 等预发布）
//     版本号写作 A.B.C = 应用.版本号.修订号：
//       A 应用位（加 1 就是另一个应用）；B 版本号（一次有主题的大更新，类似游戏的“主题更新”：
//       不能是当前版本号的修订内容、主题要与当前版本号不一致、不能是小量更新；1.(x+1).0 的更新内容不需要包含 1.x.y 的修订内容）；
//     按标准语义（SemVer 预发布规则）：测试版期间引入并保留到正式版的变更属于该正式版的更新内容，必须写入正式版发行说明
//       C 修订号（当前版本号的修订，1.x.y 都是 1.x.0 的修订版）。
//     例：1.1.0 → 1.1.1 是修订号更新；1.1.0 → 1.2.0 是版本号（主题）更新。
//   · 最小化到托盘：关闭窗口时隐藏到系统托盘（macOS 为菜单栏），后台继续运行
//   · 开机自启：登录系统后自动启动
//     （这两项是 v1.1.0 测试版起新增的；1.1.0-alpha 就能看到，不必等正式版）
//
// 读写走桌面应用的本地回环接口（需要令牌，经 fwHost.withToken 带上）：
//   GET  /__settings.json → { host: 'app', version: '1.1.0',
//                             updateChannel: 'stable', minimizeToTray: false, autoStart: false,
//                             update: { state, current, latest, error, checkedAt }, lastInstall: {...}|null }
//   POST /__settings.json { updateChannel: 'stable' | 'beta' }   // 可只传其中一个字段（部分更新）
//                       或 { minimizeToTray: true|false }
//                       或 { autoStart: true|false }
//   POST /__update/check    手动检查更新（立即返回 202 + { state: 'checking' }；随后轮询 GET /__settings.json 的 update 字段）
//   POST /__update/open-log 打开日志目录
// 应用把设置保存在本机（app-settings.json），后台更新检测按该通道挑选版本；
// 两个开关由宿主立即生效（托盘图标、系统开机启动项）。
// 设置页还会显示当前版本、上次检查结果、手动「检查更新」按钮与「打开日志目录」入口（旧宿主没有这些接口时隐藏）。

(function () {
  'use strict';

  /**
   * 显示「应用设置」所需的最低应用版本（版本号写作 应用.版本号.修订号 = A.B.C）。
   * 1.0.8-alpha 已更名为 1.1.0-alpha（v1.1.0 的测试版）：预发布比较是 1.1.0-alpha < 1.1.0，
   * 若门槛写 1.1.0 则当前 1.1.0-alpha 看不到面板。所以门槛取「1.1.0-alpha」（含）：
   *   · 1.1.0-alpha 与之后的 1.1.x / 1.2.0 正式版、1.1.0-beta / rc 都显示（预发布算在 1.1.0 之内）；
   *   · 1.0.8-alpha（更名前构建的旧版）/ 1.0.8 / 1.0.9 等更早版本不显示。
   */
  const MIN_APP_VERSION = '1.1.0-alpha';

  /** 合法的更新通道（与桌面端 UpdateChannel 一致）：正式版 / 测试版。旧版的 major / minor 已废弃。 */
  const CHANNELS = ['stable', 'beta'];
  const DEFAULT_CHANNEL = 'stable';

  /** 当前探测到的应用版本（init 时赋值；手动检查更新时用于显示）。 */
  let detectedVersion = null;

  window.fw.userPage.register('settings.app', function (ctx) {
    const fw = ctx.fw;
    const el = ctx.el;

    const section = el('usAppSection');
    const row = el('usAppUpdateRow');
    const sel = el('usAppUpdateChannel');
    const hint = el('usAppUpdateHint');
    const trayRow = el('usAppTrayRow');
    const trayToggle = el('usAppMinimizeToTray');
    const autoStartRow = el('usAppAutoStartRow');
    const autoStartToggle = el('usAppAutoStart');
    const versionRow = el('usAppVersionRow');
    const versionHint = el('usAppVersionHint');
    const checkBtn = el('usAppCheckUpdate');
    const logRow = el('usAppLogRow');
    const openLogBtn = el('usAppOpenLog');
    if (!section || !row || !sel) return;

    const host = window.fwHost;
    if (!host || typeof host.probeAsync !== 'function') return;

    // 初始保持隐藏，探测完成后再决定是否显示（宁可晚一点，也不能在浏览器里闪一下）
    section.hidden = true;
    row.hidden = true;
    if (trayRow) trayRow.hidden = true;
    if (autoStartRow) autoStartRow.hidden = true;
    if (versionRow) versionRow.hidden = true;
    if (logRow) logRow.hidden = true;

    function reveal(node) {
      if (node) node.hidden = false;
    }

    function describe(channel) {
      if (channel === 'beta') return '只要有新版本就自动更新（含测试版 / 预发布）';
      return '只自动更新到正式版（修订与版本号更新都会收到，如 1.1.0 → 1.1.1 / 1.2.0）';
    }

    function applyHint(channel) {
      if (hint) hint.textContent = describe(channel);
    }

    function settingsUrl() {
      const base = 'http://127.0.0.1:' + host.detectPort();
      return host.withToken(base + '/__settings.json');
    }

    /** 读取当前设置：{ version, updateChannel, minimizeToTray, autoStart }。失败返回 null。 */
    async function fetchSettings() {
      try {
        const res = await fetch(settingsUrl(), { cache: 'no-store', credentials: 'omit' });
        if (!res.ok) return null;
        const data = await res.json();
        if (!data || data.host !== 'app') return null;
        return data;
      } catch (e) {
        return null;
      }
    }

    /**
     * 写入一个或几个设置项（服务端按字段部分更新，未知字段忽略）。
     * 成功返回服务端回传的完整设置对象，失败返回 null。
     */
    async function postSettings(patch) {
      try {
        const res = await fetch(settingsUrl(), {
          method: 'POST',
          cache: 'no-store',
          credentials: 'omit',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (!res.ok) return null;
        const data = await res.json();
        if (!data || data.host !== 'app') return null;
        for (const k of Object.keys(patch)) {
          if (data[k] !== patch[k]) return null;
        }
        return data;
      } catch (e) {
        return null;
      }
    }

    /** 写入更新通道：成功返回 true。 */
    async function saveChannel(channel) {
      const data = await postSettings({ updateChannel: channel });
      return !!(data && data.updateChannel === channel);
    }

    function toast(msg) {
      if (fw.ui && fw.ui.toast) fw.ui.toast(msg, { type: 'success' });
    }

    function warn(msg) {
      if (fw.ui && fw.ui.alert) fw.ui.alert(msg, { type: 'error' });
    }

    /**
     * 给一个复选框绑定「切换 → POST 单个字段 → 成功保留 / 失败回滚」。
     * @param {object} toggle  复选框元素（可能不存在：模板较旧时只是不绑定）
     * @param {string} field   设置字段名（minimizeToTray / autoStart）
     * @param {string} okToast 保存成功时的提示
     * @param {string} failMsg 保存失败时的提示
     */
    function bindToggle(toggle, field, okToast, failMsg) {
      if (!toggle || typeof toggle.addEventListener !== 'function') return;
      toggle.addEventListener('change', async function () {
        const next = !!toggle.checked;
        toggle.disabled = true;
        const data = await postSettings({ [field]: next });
        if (data && data[field] === next) {
          toast(okToast);
        } else {
          toggle.checked = !next;
          warn(failMsg);
        }
        toggle.disabled = false;
      });
    }

    /** 把 update 状态对象翻译成给用户看的一行文字。 */
    function describeUpdate(u, lastInstall) {
      if (!u || typeof u !== 'object') return '';
      const current = u.current || '';
      switch (u.state) {
        case 'checking':
          return '正在检查更新…';
        case 'up_to_date':
          return '已是最新版本' + (u.checkedAt ? '（' + formatTime(u.checkedAt) + ' 检查）' : '');
        case 'update_available':
          return '发现新版本 ' + (u.latest || '') + '，正在准备安装…';
        case 'failed':
          return '检查更新失败：' + (u.error || '未知原因');
        default: {
          // idle：从未检查过；若有上次安装记录则显示
          if (lastInstall && lastInstall.to) {
            return '上次更新：' + (lastInstall.from || '') + ' → ' + lastInstall.to + (lastInstall.installedAt ? '（' + formatTime(lastInstall.installedAt) + '）' : '');
          }
          return current ? '' : '';
        }
      }
    }

    function formatTime(iso) {
      // 简单把 UTC 时间转成本地可读格式；解析失败原样返回
      try {
        const d = new Date(iso);
        if (isNaN(d.getTime())) return String(iso);
        const pad = (n) => (n < 10 ? '0' + n : '' + n);
        return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
      } catch (e) {
        return String(iso);
      }
    }

    function renderVersion(version, data) {
      if (!versionHint) return;
      let text = version ? 'v' + version : '';
      const u = data && data.update;
      const line = describeUpdate(u, data && data.lastInstall);
      if (line) text += (text ? ' · ' : '') + line;
      versionHint.textContent = text || '未知';
    }

    /** 触发一次手动检查更新：POST /__update/check，然后轮询 update 状态直到不是 checking。 */
    async function checkForUpdate() {
      if (!checkBtn) return;
      checkBtn.disabled = true;
      const url = host.withToken('http://127.0.0.1:' + host.detectPort() + '/__update/check');
      let started = false;
      try {
        const res = await fetch(url, { method: 'POST', cache: 'no-store', credentials: 'omit' });
        if (res.ok || res.status === 202) {
          started = true;
          // 响应体只是初始状态（checking）；即使解析失败也不影响已开始的检查
          try {
            const data = await res.json();
            if (data && data.state) renderVersion(detectedVersion, { update: data });
          } catch (e) { /* ignore body parse errors */ }
        }
      } catch (e) {
        started = false;
      }
      if (!started) {
        warn('无法触发检查更新，请稍后再试');
        checkBtn.disabled = false;
        return;
      }
      // 轮询：每 800ms 读一次设置接口的 update 字段，最多约 60 秒（下载可能较久）
      for (let i = 0; i < 75; i++) {
        await new Promise((r) => setTimeout(r, 800));
        const d = await fetchSettings();
        if (!d || !d.update) break;
        renderVersion(detectedVersion, d);
        if (d.update.state !== 'checking') break;
      }
      checkBtn.disabled = false;
    }

    (async function init() {
      const detected = await host.probeAsync();
      // 普通浏览器：整段不显示，也不发任何请求
      if (!detected || !detected.isApp) return;

      // 应用版本：优先用资源包清单里的 version；没有时再问一次设置接口
      let version = detected.version || null;
      let data = null;
      if (!version) {
        data = await fetchSettings();
        version = (data && data.version) || null;
      }
      // 拿不到版本号，或 1.0.x 及更早的应用：不显示「应用设置」
      if (!version || !host.isVersionAtLeast(version, MIN_APP_VERSION)) return;
      detectedVersion = version;
      reveal(section);

      // 应用版本 >= 1.1.0-alpha：显示「更新设置」
      reveal(row);

      let current = DEFAULT_CHANNEL;
      if (!data) data = await fetchSettings();
      if (data && CHANNELS.indexOf(data.updateChannel) !== -1) current = data.updateChannel;
      sel.value = current;
      applyHint(current);

      // 当前版本 + 更新状态 + 手动检查更新（宿主提供 update 字段或 /__update/check 时显示）
      if (versionRow) {
        reveal(versionRow);
        renderVersion(detectedVersion, data);
        if (checkBtn) {
          checkBtn.addEventListener('click', function () {
            return checkForUpdate();
          });
        }
      }
      // 打开日志目录：宿主支持 /__update/open-log 时显示
      if (logRow && openLogBtn) {
        reveal(logRow);
        openLogBtn.addEventListener('click', async function () {
          try {
            const res = await fetch(host.withToken('http://127.0.0.1:' + host.detectPort() + '/__update/open-log'), {
              method: 'POST',
              cache: 'no-store',
              credentials: 'omit',
            });
            if (!res.ok) warn('打开日志目录失败，请稍后再试');
          } catch (e) {
            warn('打开日志目录失败，请稍后再试');
          }
        });
      }

      // 托盘最小化 / 开机自启：设置接口返回了这两个字段时才显示并绑定（旧宿主没有就不显示）
      if (data && typeof data.minimizeToTray === 'boolean') {
        reveal(trayRow);
        if (trayToggle) {
          trayToggle.checked = data.minimizeToTray;
          bindToggle(trayToggle, 'minimizeToTray', '已保存：关闭窗口时最小化到托盘', '保存托盘设置失败，请稍后再试');
        }
      }
      if (data && typeof data.autoStart === 'boolean') {
        reveal(autoStartRow);
        if (autoStartToggle) {
          autoStartToggle.checked = data.autoStart;
          bindToggle(autoStartToggle, 'autoStart', '已保存：开机自启设置', '保存开机自启设置失败，请稍后再试');
        }
      }

      sel.addEventListener('change', async function () {
        const next = String(sel.value || '');
        const old = current;
        if (CHANNELS.indexOf(next) === -1) {
          sel.value = old;
          return;
        }
        sel.disabled = true;
        const ok = await saveChannel(next);
        if (ok) {
          current = next;
          applyHint(next);
          toast('已保存更新设置');
        } else {
          sel.value = old;
          warn('保存更新设置失败，请稍后再试');
        }
        sel.disabled = false;
      });
    })();
  });
})();
