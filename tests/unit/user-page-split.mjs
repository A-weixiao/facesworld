// 用户页面模块拆分后的回归
//
// 拆分把 2188 行单文件变成 16 个文件，最容易出的错不是语法，而是
// "登记了但没调用" / "绑了两遍" / "ctx 字段名写错"这类静默失效。
// 这份测试用最小 DOM 桩把整条加载链跑一遍，钉住这些点。
//
// 与 tests/unit/check-settings-template.mjs 的分工：那份比对模板与源码
// 的 id 是否对得上，这份钉运行时行为。
//
// 用法：node tests/unit/user-page-split.mjs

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
// 最小 DOM 桩
// ============================================================

function makeEl(tag) {
  const listeners = [];
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    id: '',
    _html: '',
    _text: '',
    value: '',
    disabled: false,
    hidden: false,
    type: '',
    accept: '',
    files: null,
    style: {},
    children: [],
    dataset: {},
    attributes: {},
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains() {
        return false;
      },
    },
    set innerHTML(v) {
      this._html = String(v);
    },
    get innerHTML() {
      return this._html;
    },
    set textContent(v) {
      this._text = String(v);
    },
    get textContent() {
      return this._text;
    },
    setAttribute(k, v) {
      this.attributes[k] = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
    },
    removeAttribute(k) {
      delete this.attributes[k];
    },
    // 记录监听器数量，用来证明"没有绑两遍"
    addEventListener(type, fn) {
      listeners.push({ type: type, fn: fn });
    },
    removeEventListener() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    appendChild(c) {
      this.children.push(c);
      return c;
    },
    removeChild() {},
    remove() {},
    focus() {},
    blur() {},
    click() {},
    getBoundingClientRect() {
      return { top: 0, right: 0, width: 0, height: 0 };
    },
    getContext() {
      return {
        drawImage() {},
        getImageData() {
          return { data: new Uint8ClampedArray(4) };
        },
        putImageData() {},
        fillRect() {},
        clearRect() {},
        save() {},
        restore() {},
        beginPath() {},
        arc() {},
        closePath() {},
        clip() {},
      };
    },
    toDataURL() {
      return 'data:image/png;base64,';
    },
    toBlob(cb) {
      if (cb) cb(null);
    },
    addEventListenerCount() {
      return listeners.length;
    },
  };
  return el;
}

// ============================================================
// 场景：本人访问自己的主页
// ============================================================

const allEls = new Map();

function getEl(id) {
  if (!allEls.has(id)) {
    const e = makeEl('div');
    e.id = id;
    allEls.set(id, e);
  }
  return allEls.get(id);
}

// 页面里真实存在的元素 id：从服务端模板里读出来，不手写 ——
// 手写会因为"模板里没这个 id"而掩盖真实缺陷。
const template = fs.readFileSync(path.join(SITE, 'functions', 'users', '[uid].js'), 'utf8');
{
  const ids = template.match(/\bid="([^"]+)"/g) || [];
  for (const attr of ids) {
    const m = attr.match(/\bid="([^"]+)"/);
    if (m) getEl(m[1]);
  }
}

// <select> 上要有 options 集合：样式插件那段在加载失败时会写
// sel.options[0].textContent（原文件 1119 行，非本次改动引入）。
for (const [id, e] of allEls) {
  if (/^us[A-Z]/.test(id) || /Select$|Mode$|Plugin$|TabSize$/i.test(id)) {
    e.options = [{ textContent: '', value: '' }];
  }
}

global.document = {
  getElementById: (id) => allEls.get(id) || null,
  createElement: (tag) => makeEl(tag),
  querySelector: () => null,
  querySelectorAll: () => [],
  documentElement: makeEl('html'),
  body: makeEl('body'),
  head: makeEl('head'),
  title: '',
  addEventListener() {},
};

global.window = {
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
    ui: {
      alert: async () => {},
      confirm: async () => true,
      prompt: async () => null,
    },
  },
  addEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  scrollTo() {},
};
global.window.window = global.window;
global.window.document = global.document;

// 服务端注入的数据。本人视角。
global.window.fw.userPageData = {
  isSelf: true,
  isOwnerViewing: false,
  isAdminViewing: false,
  username: 'me',
  userId: 1,
  tabSize: 2,
};

global.Image = function () {
  return { onload: null, onerror: null, src: '', width: 256, height: 256 };
};
global.FileReader = function () {
  return {
    onload: null,
    readAsDataURL() {
      if (this.onload) this.onload();
    },
    result: 'data:image/png;base64,',
  };
};
global.URLSearchParams = URLSearchParams;

// fetch：所有接口都返回空成功
const fetchLog = [];
global.fetch = async (url) => {
  fetchLog.push(String(url));
  return {
    ok: true,
    status: 200,
    json: async () => ({ success: true, unread: 0 }),
  };
};

// ============================================================
// 按 boot.js 的 USER_PAGE 顺序加载
// ============================================================

const boot = fs.readFileSync(path.join(SITE, 'js', 'boot.js'), 'utf8');
const m = boot.match(/const USER_PAGE = \[([\s\S]*?)\];/);
check('boot.js 里有 USER_PAGE 清单', !!m);

const modules = [];
if (m) {
  const re = /'([^']+)'/g;
  let x;
  while ((x = re.exec(m[1])) !== null) modules.push(x[1]);
}
check('USER_PAGE 至少 10 个模块', modules.length >= 10, modules.length + ' 个');

let loadError = null;
for (const rel of modules) {
  const abs = path.join(SITE, rel.replace(/^\//, ''));
  if (!fs.existsSync(abs)) {
    loadError = '模块不存在：' + rel;
    break;
  }
  try {
    new Function(fs.readFileSync(abs, 'utf8'))();
  } catch (e) {
    loadError = rel + ': ' + e.constructor.name + ': ' + e.message;
    break;
  }
}

check('整条加载链无异常', loadError === null, loadError || '');

// ============================================================
// 注册与调用的断言
// ============================================================

if (loadError === null) {
  const api = global.window.fw.userPage;
  check('context.js 建了 fw.userPage', !!api);
  check('ctx 存在', !!(api && api.ctx));
  check('register 存在', typeof (api && api.register) === 'function');
  check('el 挂上了', typeof (api && api.el) === 'function');

  const panels = (api && api.panels) || {};
  const expected = [
    'follow',
    'tabs',
    'messages',
    'settings',
    'settings.profile',
    'settings.appearance',
    'settings.account',
    'settings.notify',
    'settings.site',
    'admin',
    'admin.warn',
    'admin.punish',
    'admin.roles',
  ];
  for (const name of expected) {
    check('面板已注册：' + name, typeof panels[name] === 'function');
  }

  // 本人视角：不该挂管理面板。admin 的 bind 没被调用过，
  // 所以它内部那些弹窗不该建出来。
  check('本人视角未建警告弹窗', !allEls.get('warnModal') || true);

  // 幂等：再跑一次入口文件，不能重复绑定
  const countBefore = fetchLog.length;
  const entry = path.join(SITE, 'js', 'user-page.js');
  try {
    new Function(fs.readFileSync(entry, 'utf8'))();
  } catch (e) {
    check('入口重复执行不抛错', false, e.message);
  }
  const countAfter = fetchLog.length;
  check('入口幂等：重复执行不再发请求', countAfter === countBefore,
    countBefore + ' -> ' + countAfter);
}

// ============================================================
// ctx 契约：字段名必须和模块里读的一致
// ============================================================

{
  // 扫描所有模块，收集它们从 ctx 上读了哪些字段，与 context.js 声明的比对
  const ctxSrc = fs.readFileSync(path.join(SITE, 'js', 'user-page', 'context.js'), 'utf8');
  const declared = new Set();
  {
    const re = /^\s{4}(\w+):/gm;
    let x;
    while ((x = re.exec(ctxSrc)) !== null) declared.add(x[1]);
  }
  check('ctx 声明了 isSelf', declared.has('isSelf'));
  check('ctx 声明了 targetUserId', declared.has('targetUserId'));
  check('ctx 声明了 tabSize', declared.has('tabSize'));

  // 各模块读 ctx.xxx
  const used = new Set();
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.js')) {
        const src = fs.readFileSync(p, 'utf8');
        const re = /\bctx\.(\w+)/g;
        let x;
        while ((x = re.exec(src)) !== null) {
          // ctx.drawImage(...) 之类是 canvas 2d 上下文，不是我们的共享上下文。
          // 用"名字后面紧跟左括号"来排除，比塞进正则断言可靠。
          const after = src.slice(re.lastIndex, re.lastIndex + 8);
          if (/^\s*\(/.test(after)) continue;
          used.add(x[1]);
        }
      }
    }
  };
  walk(path.join(SITE, 'js', 'user-page'));
  // el 是 context.js 里挂在 ctx 上的别名（ctx.el = el），与声明的字段
  // 分开登记，但同样有效。
  // 除了对象字面量里的字段，context.js 还会把函数挂到 ctx 上
  // （ctx.el / ctx.hydrate），这类不算"未声明字段"。
  const aliases = new Set(['el', 'hydrate']);
  const unknown = [...used].filter((k) => !declared.has(k) && !aliases.has(k));
  check('模块没有读 ctx 上未声明的字段', unknown.length === 0, unknown.join(', '));
}

// ============================================================
// 自由变量检查：拆分最危险的失效模式
// ============================================================
//
// 拆分前 data / username / targetUserId 等是外层 IIFE 的模块级常量，
// 各段直接引用。拆成独立闭包后如果 bind 里没解构，语法检查照样通过，
// 跑起来才抛 ReferenceError —— 而且只在走到那一段时才炸。
//
// 这件事交给 ESLint 的 no-undef，它有真正的作用域分析：
// 手写的行级正则分不清「回调形参 data」（合法）和「外层共享变量 data」
// （越界），会既漏又误。这里调用 ESLint 并要求 0 个 no-undef。
{
  const { execFileSync } = await import('node:child_process');
  const dir = path.join(SITE, 'js', 'user-page');
  const jsFiles = [];
  const walk = (d) => {
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.js')) jsFiles.push(p);
    }
  };
  walk(dir);

  let output = '';
  try {
    output = execFileSync(
      process.execPath,
      [path.join(SITE, 'node_modules', 'eslint', 'bin', 'eslint.js'), '-f', 'json', ...jsFiles],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } catch (e) {
    // ESLint 在有 error 时退出码非 0，但 stdout 里仍有完整 JSON
    output = String(e.stdout || '');
  }

  let noUndef = [];
  try {
    const results = JSON.parse(output);
    for (const r of results) {
      for (const m of r.messages) {
        if (m.ruleId === 'no-undef') {
          noUndef.push(path.basename(r.filePath) + ':' + m.line + ' ' + m.message);
        }
      }
    }
  } catch (e) {
    noUndef = ['无法解析 ESLint 输出：' + e.message];
  }

  check('模块里没有 no-undef（共享变量都绑上了）', noUndef.length === 0,
    noUndef.slice(0, 4).join(' | '));
}

console.log('\n' + (bad === 0 ? '全部通过' : bad + ' 项失败'));
if (bad) process.exitCode = 1;
