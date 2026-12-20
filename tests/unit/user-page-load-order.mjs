// 用户页面的**真实加载顺序**回归
//
// 这个测试存在的理由：其他测试都是"先把 userPageData 放好，再加载模块"，
// 而真实页面的顺序曾经是反的，踩过一次坑 ——
//
//   曾经（functions/users/[uid].js）：
//     456  <script src="/js/boot.js" data-preset="user"></script>
//            boot.js 用 document.write 同步注入全部模块，**此刻数据还没有**
//     458  <script>window.fw.userPageData = {...}</script>
//     475  <script src="/js/user-page.js"></script>   ← 又引一次，面板绑两遍
//
// 后果：context.js 在加载时就把空的 userPageData 快照进 ctx，isSelf 恒为
// false，消息 / 设置 / 管理三个面板全部不绑，且不报任何错。
//
// 现在：数据注入在前，boot.js 在后，模板里不再单独引 user-page.js。
//
//   数据注入 → boot.js（注入模块 + 入口）→ color-picker.js
//
// 这个测试按当前模板里的**真实顺序**跑一遍，钉住：
//   1. 数据先于模块就位，面板能拿到真实身份
//   2. 入口只执行一次（不会绑两遍）
//   3. 模板里不再出现第二处 user-page.js 引用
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
// 先看模板：顺序对不对、有没有重复引用
// ============================================================

const tpl = fs.readFileSync(path.join(SITE, 'functions', 'users', '[uid].js'), 'utf8');
const tplLines = tpl.split(/\r?\n/);

{
  let dataLine = -1;
  let bootLine = -1;
  let dupRefs = 0;

  tplLines.forEach((l, i) => {
    if (dataLine < 0 && /window\.fw\.userPageData\s*=/.test(l)) dataLine = i + 1;
    if (bootLine < 0 && /src="\/js\/boot\.js(\?[^"]*)?"/.test(l)) bootLine = i + 1;
    if (/src="\/js\/user-page\.js"/.test(l)) dupRefs++;
  });

  check('模板里有 userPageData 注入', dataLine > 0, '第 ' + dataLine + ' 行');
  check('模板里有 boot.js', bootLine > 0, '第 ' + bootLine + ' 行');
  check('★ 数据注入在 boot.js 之前', dataLine > 0 && bootLine > 0 && dataLine < bootLine,
    '数据@' + dataLine + ' boot@' + bootLine);
  check('★ 模板不再重复引 user-page.js（预设里已有）', dupRefs === 0,
    dupRefs + ' 处');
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

const warnings = [];
const origWarn = console.warn;
console.warn = function () {
  warnings.push(Array.prototype.join.call(arguments, ' '));
};

global.window = {
  // 故意不设 userPageData：由测试按模板顺序自己注入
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

const boot = fs.readFileSync(path.join(SITE, 'js', 'boot.js'), 'utf8');
const modules = [];
{
  const m = boot.match(/const USER_PAGE = \[([\s\S]*?)\];/);
  const re = /'([^']+)'/g;
  let x;
  while (m && (x = re.exec(m[1])) !== null) modules.push(x[1]);
}

// ============================================================
// 按模板顺序执行：先注入数据，再跑 boot 那一批模块
// ============================================================

// 第 1 步：数据注入（模板里排在 boot.js 之前）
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

// 第 2 步：boot.js 注入的模块链（含入口，入口在清单最后）
let loadError = null;
for (const rel of modules) {
  try {
    run(rel);
  } catch (e) {
    loadError = rel + ': ' + e.constructor.name + ': ' + e.message;
    break;
  }
}

check('整条加载链无异常', loadError === null, loadError || '');

const api = global.window.fw && global.window.fw.userPage;
check('建立了 fw.userPage', !!api);

if (api) {
  const ctx = api.ctx;
  check('★ ctx.isSelf 为 true', ctx.isSelf === true,
    '这是踩过的坑：加载时快照会拿到空对象，面板全部不绑');
  check('★ ctx.username 拿到了值', ctx.username === 'me', JSON.stringify(ctx.username));
  check('★ ctx.data 拿到了服务端数据', !!(ctx.data && ctx.data.userId === 1));
  check('ctx.tabSize 取到服务端值', ctx.tabSize === 4, String(ctx.tabSize));
  check('入口已置 booted', api.booted === true);
  check('没有出现"找不到 userPageData"的警告',
    !warnings.some((w) => w.includes('userPageData')),
    warnings.join(' | '));
  check('★ 面板确实执行了（发出了请求）', fetchLog.length > 0, fetchLog.length + ' 个请求');
}

// ============================================================
// 幂等：再跑一次入口，不能重复绑定
// ============================================================

if (api) {
  const before = fetchLog.length;
  let againError = null;
  try {
    run('/js/user-page.js');
  } catch (e) {
    againError = e.constructor.name + ': ' + e.message;
  }
  check('入口重复执行不抛错', againError === null, againError || '');
  check('入口幂等：不再重复发请求', fetchLog.length === before, before + ' -> ' + fetchLog.length);
}

console.warn = origWarn;

console.log('\n' + (bad === 0 ? '全部通过' : bad + ' 项失败'));
if (bad) process.exitCode = 1;
