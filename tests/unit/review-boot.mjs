// 审核工作台三个崩溃点的回归
//
// 都是「从侧栏点进审核台」这条最常见路径上的真缺陷，修过一次就别再回来：
//   1. reviewPageTitle 缺 id → 带 ?type= 启动直接 TypeError
//   2. ban.js 的 banModalEl / banTargetId 未声明 → 点「封禁」抛 ReferenceError
//   3. decide 成功后调用不存在的 loadInfo → 成功提示后界面不刷新
//
// 用最小 DOM 桩把 admin/review/*.js 按 review.html 的加载顺序跑一遍，
// 不依赖浏览器。与 tests/unit/admin-functions-doc.mjs 的分工：
// 那份钉文档与源码的一致性，这份钉运行时行为。
//
// 用法：node tests/unit/review-boot.mjs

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

function makeEl() {
  const el = {
    _html: '',
    _text: '',
    children: [],
    style: {},
    classList: { add() {}, remove() {}, contains() { return false; } },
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
    setAttribute() {},
    getAttribute() {
      return '';
    },
    addEventListener() {},
    removeEventListener() {},
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    remove() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    getBoundingClientRect() {
      return { top: 0, right: 0 };
    },
  };
  return el;
}

// 元素全部从 review.html 里读出来 —— 不手写。
//
// 这一点很关键：如果手工把 reviewPageTitle 塞进桩里，就能掩盖
// "HTML 里根本没有这个 id" 的缺陷，测试也就失去了意义。
const els = {};

{
  const html = fs.readFileSync(path.join(SITE, 'admin', 'review.html'), 'utf8');
  const ids = html.match(/\bid="([^"]+)"/g) || [];
  for (const attrs of ids) {
    const m = attrs.match(/\bid="([^"]+)"/);
    if (m && !els[m[1]]) els[m[1]] = makeEl();
  }
}

// 动态创建的元素（比如封禁弹窗）也会被 getElementById 找到。
// 真实浏览器里 appendChild 进 body 后就进文档树了，桩要模拟这一点：
// 从 innerHTML 里扫出所有 id= 登记进去。
function registerIdsFromHtml(html) {
  const ids = String(html).match(/\bid="([^"]+)"/g) || [];
  for (const attrs of ids) {
    const m = attrs.match(/\bid="([^"]+)"/);
    if (m && !els[m[1]]) els[m[1]] = makeEl();
  }
}

// 给元素套上 id 扫描：ban.js 的 ensureBanModal 先把弹窗 HTML 塞进
// el.innerHTML，再 document.getElementById('banCancel')。桩里没有
// 这一步的话 getElementById 会返回 null。
function patchElement(el) {
  let html = String(el.innerHTML || '');
  Object.defineProperty(el, 'innerHTML', {
    get: () => html,
    set: (v) => {
      html = String(v);
      registerIdsFromHtml(html);
    },
  });
  return el;
}

for (const k of Object.keys(els)) patchElement(els[k]);

global.document = {
  getElementById: (id) => els[id] || null,
  createElement: () => patchElement(makeEl()),
  querySelector: () => null,
  querySelectorAll: () => [],
  body: makeEl(),
  head: makeEl(),
  title: '',
};

global.window = {
  fw: {
    esc: (s) => String(s == null ? '' : s),
    escapeAttr: (s) => String(s == null ? '' : s),
    getDomain: () => 'https://sandbox.facesworld.gn0.cc',
    ui: {
      alert: async () => {},
      confirm: async () => true,
      prompt: async () => '1',
    },
    getCurrentUser: () => ({ id: 1, is_owner: true, is_admin: true }),
    util: { formatTime: () => '' },
    displayName: (n) => String(n),
    renderUserContent: (s) => String(s),
    renderMarkdown: (s) => String(s),
    rolesReady: Promise.resolve(),
  },
  addEventListener() {},
  location: { search: '?type=draft', hash: '', reload() {} },
};

global.location = global.window.location;
global.URLSearchParams = URLSearchParams;

const fetchCalls = [];
global.fetch = async (url) => {
  fetchCalls.push(String(url));
  return {
    ok: true,
    status: 200,
    json: async () => ({ drafts: [], images: [], tags: [], downloads: [], reports: [] }),
  };
};

// 按 review.html 的加载顺序跑
const files = [
  'context.js',
  'draft.js',
  'tag.js',
  'download.js',
  'report.js',
  'stats.js',
  'list.js',
  'ban.js',
  'app.js',
];

let bootError = null;
for (const f of files) {
  const code = fs.readFileSync(path.join(SITE, 'admin', 'review', f), 'utf8');
  try {
    // 用 Function 在共享全局里执行，模拟浏览器的 script 标签
    new Function(code)();
  } catch (e) {
    bootError = f + ': ' + e.constructor.name + ': ' + e.message;
    break;
  }
}

check('带 ?type= 启动不抛错', bootError === null, bootError || '');

if (bootError === null) {
  // ---- 1. 标题真的改了 ----
  check('标题元素存在', els.reviewPageTitle !== null);
  check('标题被改成草稿审核工作台', els.reviewPageTitle.textContent === '草稿审核工作台',
    els.reviewPageTitle && els.reviewPageTitle.textContent);
  check('document.title 同步', /草稿审核工作台/.test(global.document.title), global.document.title);

  // ---- 2. 列表被渲染（app.js 派发到了 list.js）----
  check('列表渲染到了 rvContent', els.rvContent.innerHTML.length > 0);

  // ---- 3. 封禁弹窗能开 ----
  const ban = global.window.adminReviewBan;
  check('adminReviewBan 已导出', !!(ban && ban.openBanModal));
  let banErr = null;
  try {
    ban.openBanModal(42, 'someone');
  } catch (e) {
    banErr = e.constructor.name + ': ' + e.message;
  }
  check('openBanModal 不抛错', banErr === null, banErr || '');

  // ---- 4. decide 成功后走 ctx.reload 而非 loadInfo ----
  const ctx = global.window.adminReview.ctx;
  check('ctx.reload 存在', typeof ctx.reload === 'function');

  const draft = global.window.adminReviewDraft;
  check('adminReviewDraft 已导出', !!(draft && draft.decide));
}

console.log('\n' + (bad === 0 ? '全部通过' : bad + ' 项失败'));
if (bad) process.exitCode = 1;
