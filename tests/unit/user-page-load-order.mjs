// 用户页面的**真实加载顺序**回归
//
// 这个测试存在的理由：其他测试都是"先把 userPageData 放好，再加载模块"，
// 而真实页面不是这个顺序 ——
//
//   functions/users/[uid].js
//     456  <script src="/js/boot.js" data-preset="user"></script>
//            boot.js 用 document.write 同步注入全部模块，**此刻数据还没有**
//     458  <script>window.fw.userPageData = {...}</script>
//     475  <script src="/js/user-page.js"></script>
//
// 拆分时踩过这个坑：context.js 在加载时就把 userPageData 快照进 ctx，
// 拿到的是空对象，isSelf 恒为 false，消息 / 设置 / 管理三个面板全部不绑，
// 而且不报任何错 —— 页面看起来正常，只是那些面板点了没反应。
//
// 修法：context.js 建一个空 ctx 并提供 hydrate()，入口在数据就位时才读。
// 这个测试按真实顺序跑一遍，钉住"数据晚到也能生效"。
//
// 用法：node tests/unit/user-page-load-order.mjs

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

// ============================================================
// DOM 桩
// ============================================================

function makeEl() {
  const el = {
    style: {},
    value: '',
    disabled: false,
    hidden: false,
    _text: '',
    _html: '',
    options: [{ textContent: '', value: '' }],
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    set textContent(v) {
      this._text = String(v);
    },
    get textContent() {
      return this._text;
    },
    set innerHTML(v) {
      this._html = String(v);
    },
    get innerHTML() {
      return this._html;
    },
    setAttribute() {},
    getAttribute: () => null,
    addEventListener() {},
    removeEventListener() {},
    appendChild(c) {
      return c;
    },
    removeChild() {},
    remove() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getContext: () => ({
      drawImage() {},
      getImageData: () => ({ data: new Uint8ClampedArray(4) }),
      putImageData() {},
    }),
    toDataURL: () => 'data:image/png;base64,',
    getBoundingClientRect: () => ({ top: 0, right: 0, width: 0, height: 0 }),
  };
  return el;
}

const els = new Map();
const tpl = fs.readFileSync(path.join(SITE, 'functions', 'users', '[uid].js'), 'utf8');
for (const attr of tpl.match(/\bid="([^"]+)"/g) || []) {
  const id = attr.match(/\bid="([^"]+)"/)[1];
  els.set(id, makeEl());
}

global.document = {
  getElementById: (id) => els.get(id) || null,
  createElement: () => makeEl(),
  querySelector: () => null,
  querySelectorAll: () => [],
  documentElement: makeEl(),
  body: makeEl(),
  head: makeEl(),
  title: '',
  addEventListener() {},
};

const fetchLog = [];
global.fetch = async (url) => {
  fetchLog.push(String(url));
  return { ok: true, status: 200, json: async () => ({ success: true, unread: 0 }) };
};

global.window = {
  // 注意：故意**不设** userPageData，模拟 boot.js 那一批模块执行时的情况
  fw: {
    esc: (s) => String(s == null ? '' : s),
    escapeAttr: (s) => String(s == null ? '' : s),
    util: { formatTime: () => '' },
    getCurrentUser: () => ({ id: 1, username: 'me', tab_size: 2 }),
    displayName: (u) => String(u && u.username ? u.username : ''),
    displayNameById: () => '',
    openAuth: () => {},
    rolesReady: Promise.resolve(),
    renderMarkdown: (s) => String(s),
    setTheme() {},
    ui: { alert: async () => {}, confirm: async () => true, prompt: async () => null },
  },
  addEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
};
global.window.window = global.window;
global.window.document = global.document;
global.location = { search: '', hash: '', href: '' };
global.URLSearchParams = URLSearchParams;
global.Image = function () {
  return { onload: null, src: '', width: 256, height: 256 };
};
global.FileReader = function () {
  return {
    onload: null,
    readAsDataURL() {
      if (this.onload) this.onload();
    },
    result: '',
  };
};

function run(rel) {
  const abs = path.join(SITE, rel.replace(/^\//, ''));
  new Function(fs.readFileSync(abs, 'utf8'))();
}

// 取 boot.js 里的模块清单
const boot = fs.readFileSync(path.join(SITE, 'js', 'boot.js'), 'utf8');
const modules = [];
{
  const m = boot.match(/const USER_PAGE = \[([\s\S]*?)\];/);
  const re = /'([^']+)'/g;
  let x;
  while (m && (x = re.exec(m[1])) !== null) modules.push(x[1]);
}

// ============================================================
// 第一步：模拟第 456 行 —— boot.js 注入模块，此时还没有数据
// ============================================================

let step1Error = null;
try {
  for (const rel of modules) run(rel);
} catch (e) {
  step1Error = e.constructor.name + ': ' + e.message;
}
check('数据未注入时加载模块链不抛错', step1Error === null, step1Error || '');

const api = global.window.fw && global.window.fw.userPage;
check('模块链建立了 fw.userPage', !!api);

if (api) {
  check('此时 ctx.isSelf 为 false（数据还没到）', api.ctx.isSelf === false);
  check('此时没有绑定过面板（booted 未置位）', !api.booted,
    '若为 true，说明模块加载时就把空数据当成了最终态');

  const fetchBefore = fetchLog.length;

  // ============================================================
  // 第二步：模拟第 458 行 —— 服务端注入数据
  // ============================================================
  global.window.fw.userPageData = {
    isSelf: true,
    isOwnerViewing: false,
    isAdminViewing: false,
    username: 'me',
    userId: 1,
    tabSize: 4,
    bio: '简介',
    bio_css: '',
    notifyLike: true,
    notifyReply: true,
    notifyMention: false,
    emailBound: true,
    emailCount: 1,
    emailMasked: 'a***@e.com',
  };

  // ============================================================
  // 第三步：模拟第 475 行 —— 再次加载入口
  // ============================================================
  let step3Error = null;
  try {
    run('/js/user-page.js');
  } catch (e) {
    step3Error = e.constructor.name + ': ' + e.message;
  }
  check('数据就位后加载入口不抛错', step3Error === null, step3Error || '');

  const ctx = api.ctx;
  check('★ ctx.isSelf 变成 true（数据晚到也生效）', ctx.isSelf === true,
    '这是拆分时踩过的坑：加载时快照会拿到空对象，面板全部不绑');
  check('★ ctx.username 拿到了值', ctx.username === 'me', JSON.stringify(ctx.username));
  check('★ ctx.data 拿到了服务端数据', ctx.data && ctx.data.userId === 1);
  check('ctx.tabSize 取到服务端值', ctx.tabSize === 4, String(ctx.tabSize));
  check('入口已置 booted', api.booted === true);

  // 本人视角应当绑了设置面板 —— 证据是它发了请求或写了 DOM。
  // 这里用 fetch 数量判断：至少比第一步多了。
  check('★ 面板确实执行了（发出了请求）', fetchLog.length > fetchBefore,
    fetchBefore + ' -> ' + fetchLog.length);
}

// ============================================================
// 第四步：入口再执行一次，必须幂等
// ============================================================

if (api) {
  const fetchBefore = fetchLog.length;
  let againError = null;
  try {
    run('/js/user-page.js');
  } catch (e) {
    againError = e.constructor.name + ': ' + e.message;
  }
  check('入口重复执行不抛错', againError === null, againError || '');
  check('入口幂等：不再重复发请求', fetchLog.length === fetchBefore,
    fetchBefore + ' -> ' + fetchLog.length);
}

console.log('\n' + (bad === 0 ? '全部通过' : bad + ' 项失败'));
if (bad) process.exitCode = 1;
