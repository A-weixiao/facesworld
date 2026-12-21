// 设置 → 应用设置（更新设置）回归
//
// 需求：
//   · 设置面板里有一项「应用设置」，只在检测到运行在桌面应用环境里时显示；
//   · 里面有「更新设置」下拉框，选项为大版本 / 小版本 / 测试版；
//   · 只有应用版本号 >= 1.1.0 时才显示「更新设置」；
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
const rustServer = read('../facesworld-pc/rust/src/server.rs');
const rustUpdate = read('../facesworld-pc/rust/src/update.rs');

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
  check('下拉框有三个选项', !!sel && (sel[1].match(/<option /g) || []).length === 3);
  check('选项：大版本', !!sel && /value="major">大版本</.test(sel[1]));
  check('选项：小版本', !!sel && /value="minor">小版本</.test(sel[1]));
  check('选项：测试版', !!sel && /value="beta">测试版</.test(sel[1]));
  check('应用设置区块在危险设置之前', tpl.indexOf('id="usAppSection"') < tpl.indexOf('settings-section-danger'));
  check('CSS 对隐藏区块 display:none', /#usAppSection\[hidden\][\s\S]{0,120}display:\s*none/.test(css));
  check('CSS 对隐藏更新行 display:none', /#usAppUpdateRow\[hidden\][\s\S]{0,120}display:\s*none/.test(css));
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
  check('最低版本为 1.1.0', /MIN_APP_VERSION = '1\.1\.0'/.test(appJs));
  check('合法通道 major/minor/beta', /CHANNELS = \['major', 'minor', 'beta'\]/.test(appJs));
  check('默认通道 minor', /DEFAULT_CHANNEL = 'minor'/.test(appJs));
  check('浏览器环境不发请求：先判断 isApp', /if \(!detected \|\| !detected\.isApp\) return;/.test(appJs));
  check('版本低于 1.1.0 不显示', /!host\.isVersionAtLeast\(version, MIN_APP_VERSION\)\) return;/.test(appJs));
  check('使用 withToken 带令牌', /host\.withToken\(base \+ '\/__settings\.json'\)/.test(appJs));
  check('POST 时带 Content-Type', /'Content-Type': 'application\/json'/.test(appJs));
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
if (fs.existsSync(path.join(SITE, '..', 'facesworld-pc', 'rust', 'src', 'server.rs'))) {
  check('桌面端 /__packs.json 上报 version', /"version": update::CURRENT_VERSION/.test(rustServer));
  check('桌面端提供 /__settings.json', /\/__settings\.json/.test(rustServer) && /fn serve_settings/.test(rustServer));
  check('桌面端保存 updateChannel 到 app-settings.json', /APP_SETTINGS_FILE: &str = "app-settings\.json"/.test(rustUpdate));
  check('桌面端只接受 major/minor/beta', /"major" => Some\(UpdateChannel::Major\)/.test(rustUpdate) && /"beta" => Some\(UpdateChannel::Beta\)/.test(rustUpdate));
  check('桌面端默认通道为小版本', /DEFAULT: UpdateChannel = UpdateChannel::Minor/.test(rustUpdate));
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
  check('1.0.8-alpha < 1.1.0', !H.isVersionAtLeast('1.0.8-alpha', '1.1.0'));
  check('1.0.9 < 1.1.0', !H.isVersionAtLeast('1.0.9', '1.1.0'));
  check('1.1.0-alpha < 1.1.0', !H.isVersionAtLeast('1.1.0-alpha', '1.1.0'));
  check('1.1.0-beta < 1.1.0', !H.isVersionAtLeast('1.1.0-beta', '1.1.0'));
  check('1.2.0 > 1.1.0', H.isVersionAtLeast('1.2.0', '1.1.0'));
  check('2.0.0 > 1.1.0', H.isVersionAtLeast('2.0.0', '1.1.0'));
  check('v1.1.0 前缀可解析', H.isVersionAtLeast('v1.1.0', '1.1.0'));
  check('1.10.0 > 1.9.0（数字比较非字典序）', H.compareVersions('1.10.0', '1.9.0') > 0);
  check('解析失败按不小于处理为 false', !H.isVersionAtLeast('bad', '1.1.0'));

  // 显隐行为：用桩执行 settings/app.js，检查各种宿主环境
  async function runScenario({ version, channel, settingsVersion, settingsChannel, hostPresent }) {
    const selListeners = [];
    const sel = {
      value: '',
      disabled: false,
      addEventListener(type, fn) {
        selListeners.push({ type, fn });
      },
    };
    const hint = { textContent: '' };
    const els = {
      usAppSection: { hidden: true },
      usAppUpdateRow: { hidden: true },
      usAppUpdateChannel: sel,
      usAppUpdateHint: hint,
    };
    const fetchLog = [];
    const toasts = [];
    let registered = null;
    const probeVersion = version;
    const win = {
      fw: {
        ui: { toast: (m) => toasts.push(m), alert: () => {} },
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
    const ctx = {
      fw: win.fw,
      el: (id) => els[id] || null,
    };
    const sb = {
      window: win,
      document: { getElementById: (id) => els[id] || null },
      console,
      fetch: async (url, opts) => {
        fetchLog.push({ url: String(url), opts: opts || {} });
        const method = (opts && opts.method) || 'GET';
        if (method === 'POST') {
          const body = JSON.parse(opts.body);
          return { ok: true, status: 200, json: async () => ({ host: 'app', version: settingsVersion || version, updateChannel: body.updateChannel }) };
        }
        return { ok: true, status: 200, json: async () => ({ host: 'app', version: settingsVersion || version, updateChannel: settingsChannel || channel || 'minor' }) };
      },
    };
    vm.createContext(sb);
    vm.runInContext(appJs, sb);
    registered.bind(ctx);
    await new Promise((r) => setTimeout(r, 30));
    return { els, fetchLog, toasts, selListeners, hint, win };
  }

  // 普通浏览器：没有 fwHost
  {
    const r = await runScenario({ hostPresent: false });
    check('浏览器：应用设置区块保持隐藏', r.els.usAppSection.hidden === true);
    check('浏览器：更新设置行保持隐藏', r.els.usAppUpdateRow.hidden === true);
    check('浏览器：不发任何请求', r.fetchLog.length === 0);
  }
  // 应用 1.0.8-alpha：隐藏
  {
    const r = await runScenario({ version: '1.0.8-alpha', settingsVersion: '1.0.8-alpha' });
    check('应用 1.0.8-alpha：不显示应用设置', r.els.usAppSection.hidden === true);
    check('应用 1.0.8-alpha：不显示更新设置', r.els.usAppUpdateRow.hidden === true);
  }
  // 应用 1.1.0-alpha（预发布，小于 1.1.0）：隐藏
  {
    const r = await runScenario({ version: '1.1.0-alpha', settingsVersion: '1.1.0-alpha' });
    check('应用 1.1.0-alpha：不显示应用设置', r.els.usAppSection.hidden === true);
  }
  // 应用 1.1.0：显示应用设置与更新设置，并回填当前通道
  {
    const r = await runScenario({ version: '1.1.0', channel: 'major' });
    check('应用 1.1.0：显示应用设置', r.els.usAppSection.hidden === false);
    check('应用 1.1.0：显示更新设置', r.els.usAppUpdateRow.hidden === false);
    check('应用 1.1.0：回填当前通道 major', r.els.usAppUpdateChannel.value === 'major');
    check('应用 1.1.0：提示文案随通道变化', /大版本/.test(r.hint.textContent));
    check(
      '应用 1.1.0：只发一次带令牌的 GET /__settings.json 读取当前通道',
      r.fetchLog.length === 1 &&
        r.fetchLog[0].url === 'http://127.0.0.1:51234/__settings.json?__fw_token=abc' &&
        r.fetchLog[0].opts.method === undefined,
    );
  }
  // 应用 1.2.0：显示
  {
    const r = await runScenario({ version: '1.2.0', channel: 'beta' });
    check('应用 1.2.0：显示更新设置且回填 beta', r.els.usAppUpdateRow.hidden === false && r.els.usAppUpdateChannel.value === 'beta');
  }
  // 清单没有 version（旧版应用），但设置接口有 version=1.1.0
  {
    const r = await runScenario({ version: null, settingsVersion: '1.1.0', channel: 'minor' });
    check('清单缺 version 时回退问 /__settings.json', r.fetchLog.length === 1 && /\/__settings\.json/.test(r.fetchLog[0].url));
    check('回退后 1.1.0 正常显示', r.els.usAppUpdateRow.hidden === false && r.els.usAppUpdateChannel.value === 'minor');
  }
  // 清单没有 version，设置接口也没有：隐藏
  {
    const r = await runScenario({ version: null, settingsVersion: null });
    check('拿不到版本号：不显示', r.els.usAppUpdateRow.hidden === true);
  }
  // 保存流程：切换下拉框 → POST → 成功更新提示
  {
    const r = await runScenario({ version: '1.1.0', channel: 'minor' });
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
  // 提示文案按「应用.大版本.小版本」举例：大版本 1.0.8 → 1.1.0，小版本 1.1.0 → 1.1.1 / 1.2.0
  {
    const major = await runScenario({ version: '1.1.0', channel: 'major' });
    check('大版本提示示例为 1.0.8 → 1.1.0', /1\.0\.8 → 1\.1\.0/.test(major.hint.textContent));
    const minor = await runScenario({ version: '1.1.0', channel: 'minor' });
    check('小版本提示示例为 1.1.0 → 1.1.1 / 1.2.0', /1\.1\.0 → 1\.1\.1 \/ 1\.2\.0/.test(minor.hint.textContent));
    const beta = await runScenario({ version: '1.1.0', channel: 'beta' });
    check('测试版提示说明含测试版', /测试版/.test(beta.hint.textContent));
  }
}

console.log('\n' + (bad === 0 ? '全部通过' : '失败 ' + bad + ' 项'));
process.exitCode = bad === 0 ? 0 : 1;
