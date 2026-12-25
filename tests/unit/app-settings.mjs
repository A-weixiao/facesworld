// 设置 → 应用设置 回归
//
// 需求：
//   · 设置面板里有一块「应用设置」，只在检测到运行在桌面应用环境里时显示；
//   · 里面有「更新设置」下拉框，选项为正式版 / 测试版（默认正式版）；
//   · 以及两个开关：「最小化到托盘」「开机自启」；
//   · 显示当前版本、手动「检查更新」与「打开日志目录」入口（旧宿主没有这些接口时相应行隐藏）；
//   · 只有应用版本号 >= 1.1.0-alpha（v1.1.0 的测试版起）时才显示；1.0.x 与更早版本不显示；
//   · 普通浏览器里整段隐藏，不发任何请求。
//
// 用法：node tests/unit/app-settings.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');

let bad = 0;
function check(name, ok, detail) {
  if (!ok) bad++;
  console.log((ok ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

const read = (rel) => fs.readFileSync(path.join(SITE, rel), 'utf8');

const tpl = read('functions/users/[uid].js');
const boot = read('js/boot.js');
const indexJs = read('js/user-page/settings/index.js');
const appJs = read('js/user-page/settings/app.js');
const hostJs = read('js/host-detect.js');
const css = read('css/common.css');
const PC_SRC = path.join(SITE, '..', 'facesworld-pc', 'src');
const hasPc = fs.existsSync(path.join(PC_SRC, 'server.rs')) && fs.existsSync(path.join(PC_SRC, 'update.rs'));
const rustServer = hasPc ? fs.readFileSync(path.join(PC_SRC, 'server.rs'), 'utf8') : '';
const rustUpdate = hasPc ? fs.readFileSync(path.join(PC_SRC, 'update.rs'), 'utf8') : '';
const rustWin = hasPc ? fs.readFileSync(path.join(PC_SRC, 'win.rs'), 'utf8') : '';
const rustMac = hasPc ? fs.readFileSync(path.join(PC_SRC, 'mac.rs'), 'utf8') : '';
const rustAuto = hasPc ? fs.readFileSync(path.join(PC_SRC, 'autostart.rs'), 'utf8') : '';
const rustToml = hasPc ? fs.readFileSync(path.join(SITE, '..', 'facesworld-pc', 'Cargo.toml'), 'utf8') : '';

// ============================================================
// 1. 模板结构
// ============================================================
{
  check('模板有应用设置区块', /id="usAppSection"[^>]*hidden/.test(tpl));
  check('应用设置区块标题为「应用设置」', /id="usAppSection"[\s\S]{0,200}应用设置/.test(tpl));
  check('更新设置行默认隐藏', /id="usAppUpdateRow"[^>]*hidden/.test(tpl));
  check('更新设置标签为「更新设置」', /for="usAppUpdateChannel"[\s\S]{0,200}更新设置/.test(tpl));
  check('更新设置下拉框存在', /<select class="settings-select" id="usAppUpdateChannel">/.test(tpl));
  const sel = tpl.match(/id="usAppUpdateChannel">([\s\S]*?)<\/select>/);
  check('下拉框有两个选项（正式版 / 测试版）', !!sel && (sel[1].match(/<option /g) || []).length === 2);
  check('选项：正式版（stable）', !!sel && /value="stable">正式版</.test(sel[1]));
  check('选项：测试版（beta）', !!sel && /value="beta">测试版</.test(sel[1]));
  check('不再有旧的大版本 / 小版本选项', !!sel && !/value="(major|minor)"/.test(sel[1]) && !/大版本|小版本/.test(sel[1]));
  check('应用设置区块在危险设置之前', tpl.indexOf('id="usAppSection"') < tpl.indexOf('settings-section-danger'));
  check('CSS 对隐藏区块 display:none', /#usAppSection\[hidden\][\s\S]{0,160}display:\s*none/.test(css));
  check('CSS 对隐藏更新行 display:none', /#usAppUpdateRow\[hidden\][\s\S]{0,160}display:\s*none/.test(css));

  // 托盘最小化 / 开机自启 两个开关行
  check('托盘行默认隐藏', /id="usAppTrayRow"[^>]*hidden/.test(tpl));
  check('托盘行标签为「最小化到托盘」', /for="usAppMinimizeToTray"[\s\S]{0,220}最小化到托盘/.test(tpl));
  check('托盘行是复选框，默认不勾选', /<input type="checkbox" id="usAppMinimizeToTray"[^>]*>/.test(tpl) && !/id="usAppMinimizeToTray"[^>]*checked/.test(tpl));
  check('开机自启行默认隐藏', /id="usAppAutoStartRow"[^>]*hidden/.test(tpl));
  check('开机自启行标签为「开机自启」', /for="usAppAutoStart"[\s\S]{0,220}开机自启/.test(tpl));
  check('开机自启行是复选框，默认不勾选', /<input type="checkbox" id="usAppAutoStart"[^>]*>/.test(tpl) && !/id="usAppAutoStart"[^>]*checked/.test(tpl));
  check('CSS 对隐藏托盘行 display:none', /#usAppTrayRow\[hidden\][\s\S]{0,160}display:\s*none/.test(css));
  check('CSS 对隐藏开机自启行 display:none', /#usAppAutoStartRow\[hidden\][\s\S]{0,160}display:\s*none/.test(css));
  check('两个开关在应用设置区块内', tpl.indexOf('id="usAppAutoStartRow"') > tpl.indexOf('id="usAppSection"') && tpl.indexOf('id="usAppAutoStartRow"') < tpl.indexOf('settings-section-danger'));
  check('当前版本行默认隐藏且含检查更新按钮', /id="usAppVersionRow"[^>]*hidden/.test(tpl) && /id="usAppCheckUpdate"[^>]*>检查更新</.test(tpl) && /id="usAppVersionHint"/.test(tpl));
  check('日志目录行默认隐藏且含打开按钮', /id="usAppLogRow"[^>]*hidden/.test(tpl) && /id="usAppOpenLog"[^>]*>打开日志目录</.test(tpl));
  check('CSS 对隐藏版本行/日志行 display:none', /#usAppVersionRow\[hidden\][\s\S]{0,200}display:\s*none/.test(css) && /#usAppLogRow\[hidden\][\s\S]{0,200}display:\s*none/.test(css));
}

// ============================================================
// 2. 模块加载与调度
// ============================================================
{
  check('boot.js 的 USER_PAGE 加载 settings/app.js', /USER_PAGE = \[[\s\S]*?'\/js\/user-page\/settings\/app\.js'/.test(boot));
  check('settings/app.js 在 index.js 之前加载', boot.indexOf("'/js/user-page/settings/app.js'") < boot.indexOf("'/js/user-page/settings/index.js'"));
  check('index.js 调度 settings.app', /'settings\.app'/.test(indexJs));
  check('index.js 中 settings.app 排在 settings.site 之后', indexJs.indexOf("'settings.app'") > indexJs.indexOf("'settings.site'"));
  check('模块注册名为 settings.app', /register\('settings\.app'/.test(appJs));
  check('最低版本为 1.1.0-alpha（v1.1.0 的测试版起可见）', /MIN_APP_VERSION = '1\.1\.0-alpha'/.test(appJs));
  check('合法通道 stable/beta', /CHANNELS = \['stable', 'beta'\]/.test(appJs));
  check('默认通道 stable（正式版）', /DEFAULT_CHANNEL = 'stable'/.test(appJs));
  check('浏览器环境不发请求：先判断 isApp', /if \(!detected \|\| !detected\.isApp\) return;/.test(appJs));
  check('版本低于门槛不显示', /!host\.isVersionAtLeast\(version, MIN_APP_VERSION\)\) return;/.test(appJs));
  check('使用 withToken 带令牌', /host\.withToken\(base \+ '\/__settings\.json'\)/.test(appJs));
  check('POST 时带 Content-Type', /'Content-Type': 'application\/json'/.test(appJs));
  check('POST 按字段部分更新（只传变化的单个字段）', /body: JSON\.stringify\(patch\)/.test(appJs) && /postSettings\(\{ \[field\]: next \}\)/.test(appJs));
  check('开关读写字段 minimizeToTray / autoStart', /minimizeToTray/.test(appJs) && /autoStart/.test(appJs));
  check('手动检查更新：POST /__update/check 并轮询 update 状态', /'\/__update\/check'/.test(appJs) && /method: 'POST'/.test(appJs) && /d\.update\.state !== 'checking'/.test(appJs));
  check('打开日志目录：POST /__update/open-log', /'\/__update\/open-log'/.test(appJs));
  check('显示当前版本与更新状态文案', /function renderVersion/.test(appJs) && /function describeUpdate/.test(appJs) && /已是最新版本/.test(appJs) && /检查更新失败/.test(appJs));
}

// ============================================================
// 3. 宿主探测：版本上报与版本比较
// ============================================================
{
  check('host-detect 暴露 parseVersion', /parseVersion: parseVersion/.test(hostJs));
  check('host-detect 暴露 compareVersions', /compareVersions: compareVersions/.test(hostJs));
  check('host-detect 暴露 isVersionAtLeast', /isVersionAtLeast: isVersionAtLeast/.test(hostJs));
  check('探测结果记录 version', /version: typeof data\.version === 'string'/.test(hostJs));
  check('NONE 含 version: null', /manifest: null,\s*version: null/.test(hostJs));
}

// ============================================================
// 4. 桌面端接口契约（读取同级的 facesworld-pc 源码；不在时跳过）
// ============================================================
if (hasPc) {
  check('桌面端 /__packs.json 上报 version', /"version": update::CURRENT_VERSION/.test(rustServer));
  check('桌面端提供 /__settings.json', /\/__settings\.json/.test(rustServer) && /fn serve_settings/.test(rustServer));
  check('桌面端保存 updateChannel 到 app-settings.json', /APP_SETTINGS_FILE: &str = "app-settings\.json"/.test(rustUpdate));
  check('桌面端只接受 stable/beta', /"stable" => Some\(UpdateChannel::Stable\)/.test(rustUpdate) && /"beta" => Some\(UpdateChannel::Beta\)/.test(rustUpdate));
  check('桌面端默认通道为正式版', /DEFAULT: UpdateChannel = UpdateChannel::Stable/.test(rustUpdate));
  check('桌面端不再有 Major/Minor 通道', !/UpdateChannel::(Major|Minor)/.test(rustUpdate));
  check('GET/POST 设置返回三个字段（updateChannel / minimizeToTray / autoStart）', /"minimizeToTray": self\.minimize_to_tray/.test(rustUpdate) && /"autoStart": self\.auto_start/.test(rustUpdate) && /settings\.to_json\(\)/.test(rustServer));
  check('设置返回 host=app 与 version', /json!\(\{[\s\S]{0,200}"minimizeToTray"[\s\S]{0,500}insert\("host", json!\("app"\)\)/.test(rustServer) || /"host": "app"/.test(rustServer));
  check('POST 部分更新：每个字段单独校验类型', /无效的托盘设置/.test(rustServer) && /无效的开机自启设置/.test(rustServer) && /无效的更新设置/.test(rustServer));
  check('发射设置变更给 UI 线程的监听器', /set_settings_listener/.test(rustServer) && /set_settings_listener/.test(rustWin) && /set_settings_listener/.test(rustMac));
  check('Windows 托盘使用 Shell_NotifyIconW 与隐藏窗口', /Shell_NotifyIconW/.test(rustWin) && /SW_HIDE/.test(rustWin) && /WM_APP_TRAY/.test(rustWin));
  check('Windows 关闭按钮按设置隐藏到托盘', /else if app\.minimize_to_tray \{/.test(rustWin) && /app\.hide_to_tray\(\)/.test(rustWin));
  check('macOS 菜单栏状态项与关闭到菜单栏', /NSStatusBar::systemStatusBar\(\)/.test(rustMac) && /fn hide_to_tray/.test(rustMac) && /app\.minimize_to_tray/.test(rustMac));
  check('应用关闭时清理托盘', /remove_tray_icon/.test(rustWin) && /remove_tray_item/.test(rustMac));
  check('开机自启：Windows 写 HKCU Run，macOS 写 LaunchAgents', rustAuto.includes('Software\\Microsoft\\Windows\\CurrentVersion\\Run') && rustAuto.includes('RegSetValueExW') && rustAuto.includes('FacesWorld') && rustAuto.includes('LaunchAgents') && rustAuto.includes('RunAtLoad'));
  check('开机自启：关闭时删除注册表值 / plist', rustAuto.includes('RegDeleteValueW') && rustAuto.includes('pub fn apply(enabled: bool)'));
  check('开机自启：宿主按设置变化调用 autostart::apply', /autostart::apply\(next\.auto_start\)/.test(rustWin) && /autostart::apply\(next\.auto_start\)/.test(rustMac));
  check('当前版本为 1.1.1（正式版修订）', /^version = "1\.1\.1"/m.test(rustToml));
  check('桌面端提供手动检查更新与打开日志接口', /\/__update\/check/.test(rustServer) && /\/__update\/open-log/.test(rustServer) && /fn serve_update_check/.test(rustServer) && /fn serve_open_log/.test(rustServer));
  check('设置接口返回 update 状态与 lastInstall', /"update"\.to_string\(\)/.test(rustServer) && /"lastInstall"\.to_string\(\)/.test(rustServer) && /fn current_update_status/.test(rustServer));
  check('更新模块：check_update 给出失败原因 / 状态 / 时间', /pub fn check_update\(/.test(rustUpdate) && /pub struct UpdateCheck/.test(rustUpdate) && /pub fn now_utc_rfc3339/.test(rustUpdate) && /LAST_INSTALL_FILE/.test(rustUpdate));
  check('Windows 宿主：单实例互斥体 + 托盘气泡提示 + 日志目录打开', /CreateMutexW/.test(rustWin) && /SINGLE_INSTANCE_MUTEX/.test(rustWin) && /NIF_INFO/.test(rustWin) && /ShellExecuteW/.test(rustWin) && /set_update_checker/.test(rustWin) && /set_log_opener/.test(rustWin));
  check('macOS 宿主：flock 单实例 + Reopen 恢复 + 更新/日志回调', /libc::flock/.test(rustMac) && /Event::Reopen/.test(rustMac) && /NSRunningApplication/.test(rustMac) && /set_update_checker/.test(rustMac) && /set_log_opener/.test(rustMac));
  check('Linux 宿主：WebKitGTK 双视图 + 更新/日志/单实例回调存在', (() => { let src = ''; try { src = fs.readFileSync(path.join(PC_SRC, 'linux.rs'), 'utf8'); } catch (e) { return false; } return /pub\(crate\) fn run\(\)/.test(src) && /fn start_wiki/.test(src) && /fn show_editor/.test(src) && /fn sync_session_to_editor/.test(src) && /set_update_checker/.test(src) && /set_log_opener/.test(src) && /fn acquire_single_instance/.test(src) && /libc::flock/.test(src) && /SIGUSR1/.test(src) && /GtkStatusIcon|gtk_status_icon/.test(src); })());
  check('Linux 依赖：rustls、wry os-webview、tao x11、gtk、webkit2gtk、libc', /rustls-tls/.test(rustToml) && /os-webview/.test(rustToml) && /gtk = "0\.19"/.test(rustToml) && /webkit2gtk = "3"/.test(rustToml) && /target_os = "linux"/.test(rustToml));
  check('Linux 打包与 CI 文件齐全', fs.existsSync(path.join(SITE, '..', 'facesworld-pc', 'scripts/bundle-linux.sh')) && fs.existsSync(path.join(SITE, '..', 'facesworld-pc', '.github/workflows/build-linux.yml')) && /name: build-linux/.test(fs.readFileSync(path.join(SITE, '..', 'facesworld-pc', '.github/workflows/build-linux.yml'), 'utf8')));
} else {
  console.log('SKIP  桌面端源码不在相邻目录，跳过接口契约检查');
}

// ============================================================
// 5. 行为测试：在沙箱里跑 host-detect.js 的版本比较 + settings/app.js 的显隐逻辑
// ============================================================
{
  const vm = await import('node:vm');
  // 版本比较：直接加载 host-detect.js
  const sandbox = { window: {}, sessionStorage: { getItem: () => null, setItem() {} } };
  sandbox.window.location = { search: '' };
  vm.createContext(sandbox);
  vm.runInContext(hostJs, sandbox);
  const H = sandbox.window.fwHost;
  check('parseVersion 解析 1.1.0', JSON.stringify(H.parseVersion('1.1.0')) === JSON.stringify({ major: 1, minor: 1, patch: 0, pre: [] }));
  check('parseVersion 拒绝非法串', H.parseVersion('') === null && H.parseVersion('1.1') === null && H.parseVersion('abc') === null);
  check('1.1.0 >= 1.1.0', H.isVersionAtLeast('1.1.0', '1.1.0'));
  check('1.1.0-alpha >= 1.1.0-alpha（门槛含预发布本身）', H.isVersionAtLeast('1.1.0-alpha', '1.1.0-alpha'));
  check('1.1.0-beta >= 1.1.0-alpha', H.isVersionAtLeast('1.1.0-beta', '1.1.0-alpha'));
  check('1.1.0 >= 1.1.0-alpha', H.isVersionAtLeast('1.1.0', '1.1.0-alpha'));
  check('1.0.8-alpha < 1.1.0-alpha', !H.isVersionAtLeast('1.0.8-alpha', '1.1.0-alpha'));
  check('1.0.8 < 1.1.0-alpha', !H.isVersionAtLeast('1.0.8', '1.1.0-alpha'));
  check('1.0.9 < 1.1.0-alpha', !H.isVersionAtLeast('1.0.9', '1.1.0-alpha'));
  check('1.1.0-alpha.2 > 1.1.0-alpha', H.compareVersions('1.1.0-alpha.2', '1.1.0-alpha') > 0);
  check('1.2.0-alpha >= 1.1.0-alpha', H.isVersionAtLeast('1.2.0-alpha', '1.1.0-alpha'));
  check('1.2.0 > 1.1.0', H.isVersionAtLeast('1.2.0', '1.1.0'));
  check('2.0.0 > 1.1.0', H.isVersionAtLeast('2.0.0', '1.1.0'));
  check('v1.1.0 前缀可解析', H.isVersionAtLeast('v1.1.0', '1.1.0'));
  check('1.10.0 > 1.9.0（数字比较非字典序）', H.compareVersions('1.10.0', '1.9.0') > 0);
  check('解析失败按不小于处理为 false', !H.isVersionAtLeast('bad', '1.1.0-alpha'));

  // 显隐行为：用桩执行 settings/app.js，检查各种宿主环境
  async function runScenario({ version, channel, settingsVersion, settingsChannel, hostPresent, tray, autoStart, postFails, settingsFails, noToggles, updateState, lastInstall, checkSequence, legacyHost, checkFails, openLogFails }) {
    const selListeners = [];
    const sel = {
      value: '',
      disabled: false,
      listeners: [],
      addEventListener(type, fn) {
        selListeners.push({ type, fn });
        this.listeners.push({ type, fn });
      },
    };
    const hint = { textContent: '' };
    const makeToggle = () => {
      const listeners = [];
      return {
        checked: false,
        disabled: false,
        listeners,
        addEventListener(type, fn) {
          listeners.push({ type, fn });
        },
      };
    };
    const trayToggle = makeToggle();
    const autoStartToggle = makeToggle();
    const makeButton = () => {
      const listeners = [];
      return { disabled: false, listeners, addEventListener(type, fn) { listeners.push({ type, fn }); } };
    };
    const checkBtn = makeButton();
    const openLogBtn = makeButton();
    const versionHint = { textContent: '' };
    const els = {
      usAppSection: { hidden: true },
      usAppUpdateRow: { hidden: true },
      usAppUpdateChannel: sel,
      usAppUpdateHint: hint,
      usAppTrayRow: { hidden: true },
      usAppMinimizeToTray: trayToggle,
      usAppAutoStartRow: { hidden: true },
      usAppAutoStart: autoStartToggle,
      usAppVersionRow: { hidden: true },
      usAppVersionHint: versionHint,
      usAppCheckUpdate: checkBtn,
      usAppLogRow: { hidden: true },
      usAppOpenLog: openLogBtn,
    };
    if (noToggles) {
      delete els.usAppTrayRow;
      delete els.usAppMinimizeToTray;
      delete els.usAppAutoStartRow;
      delete els.usAppAutoStart;
    }
    const fetchLog = [];
    const toasts = [];
    const alerts = [];
    let registered = null;
    const probeVersion = version;
    const win = {
      fw: {
        ui: { toast: (m) => toasts.push({ msg: m }), alert: (m) => alerts.push(m) },
        userPage: { register: (name, bind) => { registered = { name, bind }; } },
      },
    };
    if (hostPresent !== false) {
      win.fwHost = {
        probeAsync: async () => ({ isApp: true, version: probeVersion }),
        detectPort: () => 51234,
        withToken: (url) => url + (url.indexOf('?') === -1 ? '?' : '&') + '__fw_token=abc',
        parseVersion: H.parseVersion,
        compareVersions: H.compareVersions,
        isVersionAtLeast: H.isVersionAtLeast,
      };
    }
    let serverState = {
      updateChannel: settingsChannel || channel || 'stable',
      minimizeToTray: tray === 'absent' ? false : (typeof tray === 'boolean' ? tray : false),
      autoStart: autoStart === 'absent' ? false : (typeof autoStart === 'boolean' ? autoStart : false),
    };
    let update = updateState || { state: 'idle', current: settingsVersion || version || null, latest: null, error: null, checkedAt: null };
    const checkSeq = Array.isArray(checkSequence) ? checkSequence.slice() : null;
    let pendingCheck = null;
    let openLogCalls = 0;
    const isLegacy = legacyHost === true || tray === 'absent' || autoStart === 'absent';
    const ctx = {
      fw: win.fw,
      el: (id) => els[id] || null,
    };
    const sb = {
      window: win,
      document: { getElementById: (id) => els[id] || null },
      console,
      setTimeout: (fn, ms) => setTimeout(fn, 0),
      fetch: async (url, opts) => {
        const method = (opts && opts.method) || 'GET';
        fetchLog.push({ url: String(url), opts: opts || {} });
        const u = String(url);
        if (u.indexOf('/__update/check') !== -1) {
          if (method === 'POST') {
            if (checkFails) return { ok: false, status: 500, json: async () => ({ error: 'boom' }) };
            pendingCheck = checkSeq ? checkSeq.slice() : ['up_to_date'];
            return { ok: true, status: 202, json: async () => ({ state: 'checking', current: settingsVersion || version || null, latest: null, error: null, checkedAt: null }) };
          }
          return { ok: true, status: 200, json: async () => update };
        }
        if (u.indexOf('/__update/open-log') !== -1) {
          if (method === 'POST') {
            openLogCalls++;
            if (openLogFails) return { ok: false, status: 500, json: async () => ({ error: 'boom' }) };
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
          }
          return { ok: false, status: 405, json: async () => ({ error: 'method' }) };
        }
        if (method === 'POST') {
          if (postFails) return { ok: false, status: 500, json: async () => ({ error: 'boom' }) };
          const body = JSON.parse(opts.body);
          serverState = { ...serverState, ...body };
          return { ok: true, status: 200, json: async () => ({ host: 'app', version: settingsVersion || version, ...serverState }) };
        }
        if (settingsFails) return { ok: false, status: 500, json: async () => ({}) };
        if (pendingCheck && pendingCheck.length > 0) {
          const nextState = pendingCheck.shift();
          update = { state: nextState, current: settingsVersion || version || null, latest: nextState === 'update_available' ? '1.2.0' : null, error: nextState === 'failed' ? '无法连接更新服务器' : null, checkedAt: '2026-12-24T12:00:00Z' };
        }
        const sv = settingsVersion === null ? null : (settingsVersion || version);
        return {
          ok: true,
          status: 200,
          json: async () => isLegacy ? { host: 'app', version: sv, updateChannel: serverState.updateChannel } : { host: 'app', version: sv, updateChannel: serverState.updateChannel, minimizeToTray: serverState.minimizeToTray, autoStart: serverState.autoStart, update, lastInstall: lastInstall === undefined ? null : lastInstall },
        };
      },
    };
    vm.createContext(sb);
    vm.runInContext(appJs, sb);
    registered.bind(ctx);
    await new Promise((r) => setTimeout(r, 30));
    return { els, fetchLog, toasts, alerts, selListeners, hint, win, trayToggle, autoStartToggle, versionHint, checkBtn, openLogBtn, getOpenLogCalls: () => openLogCalls };
  }

  // 普通浏览器：没有 fwHost
  {
    const r = await runScenario({ hostPresent: false });
    check('浏览器：应用设置区块保持隐藏', r.els.usAppSection.hidden === true);
    check('浏览器：更新设置行保持隐藏', r.els.usAppUpdateRow.hidden === true);
    check('浏览器：托盘行保持隐藏', r.els.usAppTrayRow.hidden === true);
    check('浏览器：开机自启行保持隐藏', r.els.usAppAutoStartRow.hidden === true);
    check('浏览器：不发任何请求', r.fetchLog.length === 0);
  }
  // 应用 1.0.8-alpha：隐藏
  {
    const r = await runScenario({ version: '1.0.8-alpha', settingsVersion: '1.0.8-alpha' });
    check('应用 1.0.8-alpha：不显示应用设置', r.els.usAppSection.hidden === true);
    check('应用 1.0.8-alpha：不显示更新设置', r.els.usAppUpdateRow.hidden === true);
    check('应用 1.0.8-alpha：不显示托盘/自启', r.els.usAppTrayRow.hidden === true && r.els.usAppAutoStartRow.hidden === true);
  }
  // 应用 1.0.8：隐藏（稳定版号也低于 1.1.0-alpha）
  {
    const r = await runScenario({ version: '1.0.8', settingsVersion: '1.0.8' });
    check('应用 1.0.8：不显示应用设置', r.els.usAppSection.hidden === true);
  }
  // 应用 1.1.0-alpha（v1.1.0 的测试版）：现在起显示，含托盘与自启
  {
    const r = await runScenario({ version: '1.1.0-alpha', settingsVersion: '1.1.0-alpha' });
    check('应用 1.1.0-alpha：显示应用设置', r.els.usAppSection.hidden === false);
    check('应用 1.1.0-alpha：显示更新设置', r.els.usAppUpdateRow.hidden === false);
    check('应用 1.1.0-alpha：显示托盘与开机自启', r.els.usAppTrayRow.hidden === false && r.els.usAppAutoStartRow.hidden === false);
    check('应用 1.1.0-alpha：只发一次 GET', r.fetchLog.length === 1 && r.fetchLog[0].opts.method === undefined);
  }
  // 应用 1.1.0：显示应用设置与更新设置，并回填当前通道与两个开关
  {
    const r = await runScenario({ version: '1.1.0', channel: 'stable', tray: true, autoStart: true });
    check('应用 1.1.0：显示应用设置', r.els.usAppSection.hidden === false);
    check('应用 1.1.0：显示更新设置', r.els.usAppUpdateRow.hidden === false);
    check('应用 1.1.0：回填当前通道 stable', r.els.usAppUpdateChannel.value === 'stable');
    check('应用 1.1.0：正式版提示文案含「正式版」', /正式版/.test(r.hint.textContent));
    check('应用 1.1.0：托盘/自启行显示并回填 true', r.els.usAppTrayRow.hidden === false && r.els.usAppAutoStartRow.hidden === false && r.els.usAppMinimizeToTray.checked === true && r.els.usAppAutoStart.checked === true);
    check(
      '应用 1.1.0：只发一次带令牌的 GET /__settings.json 读取当前设置',
      r.fetchLog.length === 1 &&
        r.fetchLog[0].url === 'http://127.0.0.1:51234/__settings.json?__fw_token=abc' &&
        r.fetchLog[0].opts.method === undefined,
    );
  }
  // 旧宿主（1.1.0 但没有这两个字段）：不显示开关，不报错
  {
    const r = await runScenario({ version: '1.1.0', tray: 'absent', autoStart: 'absent' });
    check('宿主没有 minimizeToTray：托盘行保持隐藏', r.els.usAppTrayRow.hidden === true);
    check('宿主没有 autoStart：自启行保持隐藏', r.els.usAppAutoStartRow.hidden === true);
    check('旧宿主：默认 false 不勾选', r.els.usAppMinimizeToTray.checked === false && r.els.usAppAutoStart.checked === false);
  }
  // 模板没有新元素时也不崩
  {
    const r = await runScenario({ version: '1.1.0', noToggles: true });
    check('模板缺开关元素：面板仍显示且不抛错', r.els.usAppSection.hidden === false && r.els.usAppUpdateRow.hidden === false);
  }
  // 应用 1.2.0：显示
  {
    const r = await runScenario({ version: '1.2.0', channel: 'beta' });
    check('应用 1.2.0：显示更新设置且回填 beta', r.els.usAppUpdateRow.hidden === false && r.els.usAppUpdateChannel.value === 'beta');
  }
  // 清单没有 version（旧版应用），但设置接口有 version=1.1.0
  {
    const r = await runScenario({ version: null, settingsVersion: '1.1.0', channel: 'stable' });
    check('清单缺 version 时回退问 /__settings.json', r.fetchLog.length === 1 && /\/__settings\.json/.test(r.fetchLog[0].url));
    check('回退后 1.1.0 正常显示', r.els.usAppUpdateRow.hidden === false && r.els.usAppUpdateChannel.value === 'stable');
  }
  // 清单没有 version，设置接口也没有：隐藏
  {
    const r = await runScenario({ version: null, settingsVersion: null });
    check('拿不到版本号：不显示', r.els.usAppUpdateRow.hidden === true);
  }
  // 设置接口失败：默认值仍可用（更新通道），但开关不显示（没有服务端数据不敢显示错状态）
  {
    const r = await runScenario({ version: '1.1.0', settingsFails: true });
    check('设置接口失败：更新设置仍显示且为默认 stable', r.els.usAppUpdateRow.hidden === false && r.els.usAppUpdateChannel.value === 'stable');
    check('设置接口失败：开关行不显示', r.els.usAppTrayRow.hidden === true && r.els.usAppAutoStartRow.hidden === true);
  }
  // 保存流程：切换下拉框 → POST → 成功更新提示
  {
    const r = await runScenario({ version: '1.1.0', channel: 'stable' });
    const sel = r.els.usAppUpdateChannel;
    sel.value = 'beta';
    const onChange = r.selListeners.find((l) => l.type === 'change');
    check('绑定了 change 监听', !!onChange);
    await onChange.fn();
    const post = r.fetchLog.find((f) => f.opts.method === 'POST');
    check('切换后 POST /__settings.json', !!post && /\/__settings\.json/.test(post.url) && /__fw_token=abc/.test(post.url));
    check('POST 体为 { updateChannel: "beta" }', !!post && post.opts.body === JSON.stringify({ updateChannel: 'beta' }));
    check('保存成功后提示已保存', r.toasts.length === 1);
    check('保存成功后提示文案更新为测试版', /测试版/.test(r.hint.textContent));
    check('保存后恢复可用', sel.disabled === false);
  }
  // 更新通道保存失败：回滚并提示
  {
    const r = await runScenario({ version: '1.1.0', channel: 'stable', postFails: true });
    r.els.usAppUpdateChannel.value = 'beta';
    await r.selListeners.find((l) => l.type === 'change').fn();
    check('更新通道保存失败：回滚为 stable 并提示错误', r.els.usAppUpdateChannel.value === 'stable' && r.alerts.length === 1 && r.toasts.length === 0);
  }
  // 托盘最小化开关：开启 → POST 只含 minimizeToTray: true → 成功保留 + toast
  {
    const r = await runScenario({ version: '1.1.0', tray: false });
    const t = r.els.usAppMinimizeToTray;
    check('托盘开关初始 false', t.checked === false);
    t.checked = true;
    await t.listeners.find((l) => l.type === 'change').fn();
    const post = r.fetchLog.find((f) => f.opts.method === 'POST');
    check('托盘开关 POST 体仅 { minimizeToTray: true }', !!post && post.opts.body === JSON.stringify({ minimizeToTray: true }));
    check('托盘开关保存成功：保留勾选并提示', t.checked === true && t.disabled === false && r.toasts.length === 1 && /托盘/.test(r.toasts[0].msg));
    // 再关闭
    t.checked = false;
    await t.listeners.find((l) => l.type === 'change').fn();
    const post2 = r.fetchLog.filter((f) => f.opts.method === 'POST')[1];
    check('托盘开关 POST 体仅 { minimizeToTray: false }', !!post2 && post2.opts.body === JSON.stringify({ minimizeToTray: false }));
    check('托盘开关关闭成功：保持未勾选', t.checked === false && t.disabled === false && r.toasts.length === 2);
  }
  // 托盘最小化开关保存失败：回滚 + alert
  {
    const r = await runScenario({ version: '1.1.0', tray: false, postFails: true });
    const t = r.els.usAppMinimizeToTray;
    t.checked = true;
    await t.listeners.find((l) => l.type === 'change').fn();
    check('托盘开关保存失败：回滚为未勾选并提示错误', t.checked === false && t.disabled === false && r.alerts.length === 1 && r.toasts.length === 0);
  }
  // 开机自启开关：开启 / 关闭 / 失败回滚
  {
    const r = await runScenario({ version: '1.1.0', autoStart: false });
    const a = r.els.usAppAutoStart;
    a.checked = true;
    await a.listeners.find((l) => l.type === 'change').fn();
    const post = r.fetchLog.find((f) => f.opts.method === 'POST');
    check('自启开关 POST 体仅 { autoStart: true }', !!post && post.opts.body === JSON.stringify({ autoStart: true }));
    check('自启开关保存成功：保留勾选并提示', a.checked === true && a.disabled === false && r.toasts.length === 1 && /开机自启/.test(r.toasts[0].msg));
  }
  {
    const r = await runScenario({ version: '1.1.0', autoStart: false, postFails: true });
    const a = r.els.usAppAutoStart;
    a.checked = true;
    await a.listeners.find((l) => l.type === 'change').fn();
    check('自启开关保存失败：回滚为未勾选并提示错误', a.checked === false && a.disabled === false && r.alerts.length === 1 && r.toasts.length === 0);
  }
  // 提示文案按「应用.版本号.修订号」举例：正式版 1.1.0 → 1.1.1（修订）/ 1.2.0（版本号）；测试版含测试版
  {
    const stable = await runScenario({ version: '1.1.0', channel: 'stable' });
    check('正式版提示说明只更新到正式版并举例 1.1.0 → 1.1.1 / 1.2.0', /正式版/.test(stable.hint.textContent) && /1\.1\.0 → 1\.1\.1 \/ 1\.2\.0/.test(stable.hint.textContent));
    const beta = await runScenario({ version: '1.1.0', channel: 'beta' });
    check('测试版提示说明含测试版', /测试版/.test(beta.hint.textContent));
  }


  // ---- 当前版本显示 + 手动检查更新 + 打开日志目录 ----
  {
    // 1.1.0-alpha：显示当前版本行；idle 且无安装记录时只显示版本号
    const r = await runScenario({ version: '1.1.0-alpha', settingsVersion: '1.1.0-alpha' });
    check('当前版本行显示（1.1.0-alpha）', r.els.usAppVersionRow.hidden === false);
    check('版本号文字显示 v1.1.0-alpha', /v1\.1\.0-alpha/.test(r.versionHint.textContent));
    check('日志行显示且绑定打开按钮', r.els.usAppLogRow.hidden === false && r.openLogBtn.listeners.length === 1);
    check('检查更新按钮已绑定', r.checkBtn.listeners.length === 1);
    // 点击「打开日志目录」→ POST /__update/open-log
    await r.openLogBtn.listeners[0].fn();
    const logPost = r.fetchLog.find((f) => /\/__update\/open-log/.test(f.url));
    check('打开日志目录：POST /__update/open-log 带令牌', !!logPost && logPost.opts.method === 'POST' && /__fw_token=abc/.test(logPost.url));
    check('打开日志目录成功：不弹错误', r.alerts.length === 0 && r.getOpenLogCalls() === 1);
  }
  // 打开日志失败：提示错误
  {
    const r = await runScenario({ version: '1.1.0', openLogFails: true });
    await r.openLogBtn.listeners[0].fn();
    check('打开日志目录失败：提示错误', r.alerts.length === 1 && /日志目录/.test(r.alerts[0]));
  }
  // idle + 上次安装记录：显示「上次更新：from → to」
  {
    const r = await runScenario({ version: '1.1.0', settingsVersion: '1.1.0', lastInstall: { from: '1.1.0-alpha', to: '1.1.0', installedAt: '2026-12-24T12:00:00Z' } });
    check('有上次安装记录时显示上次更新信息', /上次更新：1\.1\.0-alpha → 1\.1\.0/.test(r.versionHint.textContent));
  }
  // 手动检查：checking → up_to_date
  {
    const r = await runScenario({ version: '1.1.0', checkSequence: ['up_to_date'] });
    const p = r.checkBtn.listeners[0].fn();
    await p;
    const post = r.fetchLog.find((f) => /\/__update\/check/.test(f.url) && f.opts.method === 'POST');
    check('检查更新：POST /__update/check 带令牌', !!post && /__fw_token=abc/.test(post.url));
    check('检查更新完成：显示已是最新版本', /已是最新版本/.test(r.versionHint.textContent));
    check('检查更新完成：按钮恢复可用', r.checkBtn.disabled === false);
  }
  // 手动检查：checking → checking → update_available
  {
    const r = await runScenario({ version: '1.1.0', checkSequence: ['checking', 'update_available'] });
    await r.checkBtn.listeners[0].fn();
    check('发现新版本：显示新版本号并提示正在准备安装', /发现新版本 1\.2\.0/.test(r.versionHint.textContent) && /正在准备安装/.test(r.versionHint.textContent));
  }
  // 手动检查失败：显示失败原因
  {
    const r = await runScenario({ version: '1.1.0', checkSequence: ['failed'] });
    await r.checkBtn.listeners[0].fn();
    check('检查更新失败：显示失败原因', /检查更新失败：无法连接更新服务器/.test(r.versionHint.textContent));
  }
  // 触发检查失败（接口 500）：提示无法触发，按钮恢复
  {
    const r = await runScenario({ version: '1.1.0', checkFails: true });
    await r.checkBtn.listeners[0].fn();
    check('无法触发检查更新：提示错误且按钮恢复', r.alerts.length === 1 && r.checkBtn.disabled === false);
  }
  // 旧宿主（没有 update/lastInstall 字段）：仍显示版本号与按钮，但状态为空
  {
    const r = await runScenario({ version: '1.1.0', settingsVersion: '1.1.0', legacyHost: true });
    check('旧宿主：版本行仍显示当前版本号', r.els.usAppVersionRow.hidden === false && /v1\.1\.0/.test(r.versionHint.textContent));
  }

}

console.log('\n' + (bad === 0 ? '全部通过' : '失败 ' + bad + ' 项'));
process.exitCode = bad === 0 ? 0 : 1;
