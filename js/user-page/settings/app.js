// 用户页面：设置面板 · 应用设置
//
// 只在桌面应用里显示（普通浏览器访问个人主页时整段隐藏，什么也不做）。
// 应用版本 >= 1.1.0 时再显示「更新设置」下拉框：
//   · 大版本：只有「大版本」位 X 增加时才更新（1.X.y → 更高 X 的正式版）
//   · 小版本：大版本位 X 或小版本位 Y 增加时更新（1.1.0 → 1.2.0 / 2.0.0），仅修订号变化不更新
//   · 测试版：只要有更新的版本就更新（含预发布）
// 注：按语义化版本是「大版本.小版本.修订号」，但按应用的叫法是「应用.大版本.小版本」，
// 所以这里把 1.x.y 的 X 叫大版本、Y 叫小版本，与下拉框选项一一对应。
//
// 读写走桌面应用的本地回环接口（需要令牌，经 fwHost.withToken 带上）：
//   GET  /__settings.json → { host: 'app', version: '1.1.0', updateChannel: 'minor' }
//   POST /__settings.json { updateChannel: 'major' | 'minor' | 'beta' }
// 应用把通道保存在本机（app-settings.json），后台更新检测按该通道挑选版本。

(function () {
  'use strict';

  /** 显示「应用设置」所需的最低应用版本（语义化 major.minor.patch = 应用.大版本.小版本）。 */
  const MIN_APP_VERSION = '1.1.0';

  /** 合法的更新通道（与桌面端 UpdateChannel 一致）。 */
  const CHANNELS = ['major', 'minor', 'beta'];
  const DEFAULT_CHANNEL = 'minor';

  window.fw.userPage.register('settings.app', function (ctx) {
    const fw = ctx.fw;
    const el = ctx.el;

    const section = el('usAppSection');
    const row = el('usAppUpdateRow');
    const sel = el('usAppUpdateChannel');
    const hint = el('usAppUpdateHint');
    if (!section || !row || !sel) return;

    const host = window.fwHost;
    if (!host || typeof host.probeAsync !== 'function') return;

    // 初始保持隐藏，探测完成后再决定是否显示（宁可晚一点，也不能在浏览器里闪一下）
    section.hidden = true;
    row.hidden = true;

    function reveal(node) {
      if (node) node.hidden = false;
    }

    function describe(channel) {
      if (channel === 'major') return '仅当大版本更新时自动更新（如 1.1.0 → 2.0.0）';
      if (channel === 'beta') return '只要有新版本就自动更新（含测试版）';
      return '当小版本更新时自动更新（如 1.1.0 → 1.2.0），仅修订号变化不更新';
    }

    function applyHint(channel) {
      if (hint) hint.textContent = describe(channel);
    }

    function settingsUrl() {
      const base = 'http://127.0.0.1:' + host.detectPort();
      return host.withToken(base + '/__settings.json');
    }

    /** 读取当前设置：{ version, updateChannel }。失败返回 null。 */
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

    /** 写入更新通道：成功返回 true。 */
    async function saveChannel(channel) {
      try {
        const res = await fetch(settingsUrl(), {
          method: 'POST',
          cache: 'no-store',
          credentials: 'omit',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ updateChannel: channel }),
        });
        if (!res.ok) return false;
        const data = await res.json();
        return !!(data && data.host === 'app' && data.updateChannel === channel);
      } catch (e) {
        return false;
      }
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
      reveal(section);

      // 应用版本 >= 1.1.0：显示「更新设置」
      reveal(row);

      let current = DEFAULT_CHANNEL;
      if (!data) data = await fetchSettings();
      if (data && CHANNELS.indexOf(data.updateChannel) !== -1) current = data.updateChannel;
      sel.value = current;
      applyHint(current);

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
          if (fw.ui && fw.ui.toast) {
            fw.ui.toast('已保存更新设置', { type: 'success' });
          }
        } else {
          sel.value = old;
          if (fw.ui && fw.ui.alert) {
            fw.ui.alert('保存更新设置失败，请稍后再试', { type: 'error' });
          }
        }
        sel.disabled = false;
      });
    })();
  });
})();
