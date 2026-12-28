// 全站 HTML 骨架一致性检查
//
// 背景：页面中有 8 个的正文容器与其余页面不同——4 个干脆没有
// `.region-content`，2 个用 `.showcase-content`，2 个有自己的扁平结构。
// 后果不是"看起来不一样"这么简单：
//
//   · `.region-content` 承载 34 条排版规则（p 的字号行高、a 的颜色、
//     code 的底纹、h2 的分隔线……）。缺了它，正文就退化成浏览器默认样式。
//   · js/content.js 的图片授权注入要求 `.region-content` 与
//     `#fw-license-root` **同时存在**，缺一个就静默 return，功能消失且不报错。
//   · js/page-actions.js 找不到 `.region-content` 时把工具卡片塞进
//     `.page-container`，位置与其它页面不一致。
//
// 这里把这些约定固化成断言，防止新页面再长歪。
//
// 用法：node tests/unit/check-skeleton.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');
const SKIP = /node_modules|[\\/](drafts|local--files|\.git|_audit)[\\/]/;

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (SKIP.test(p)) continue;
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

let failures = 0;
function check(name, ok, detail) {
  if (!ok) failures++;
  console.log((ok ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

/** UTF-8 无 BOM 读取：站点文件全是 UTF-8，混入 BOM 会破坏 CSS/JS 解析。 */
function readUtf8(file) {
  const bytes = fs.readFileSync(file);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

const files = walk(SITE, []).sort();
const pages = files.map(function (f) {
  const src = readUtf8(f);
  const rel = path.relative(SITE, f).replace(/\\/g, '/');
  const headEnd = src.indexOf('</head>');
  const body = src.slice(src.indexOf('<body'));

  return {
    rel,
    src,
    body,
    head: src.slice(0, headEnd === -1 ? 0 : headEnd),
    hasRegion: /class="[^"]*region-content/.test(body),
    hasShowcase: /class="[^"]*showcase-content/.test(body),
    hasMainContainer: /<main[^>]*class="[^"]*page-container/.test(body),
    hasLicenseRoot: /id="fw-license-root"/.test(body),
    hasHeader: /<header[^>]*class="[^"]*site-header/.test(body),
    hasFooter: /<footer[^>]*class="[^"]*site-footer/.test(body),
    hasSidebar: /<aside[^>]*class="[^"]*left-sidebar/.test(body),
    hasToggle: /<button[^>]*class="[^"]*sidebar-toggle/.test(body),
    hasWrapper: /<div[^>]*class="[^"]*wiki-wrapper/.test(body),
    hasDoctype: /^<!DOCTYPE html>/i.test(src.trimStart()),
    lang: (src.match(/<html[^>]*lang="([^"]*)"/) || [])[1] || '',
    preset: (src.match(/boot\.js(?:\?[^"]*)?"\s+data-preset="([^"]*)"/) || [])[1] || '',
  };
});

// ============================================================
// 1. 外壳挂载点必须齐全
// ============================================================
//
// 这五个点是 js/layout.js 与 CSS 共同依赖的。缺任何一个，页面就会少一块
// 外壳（没有侧栏 / 没有页头 / 页脚不显示），而 HTML 本身不会报错。

// 44 -> 42：统一搜索上线时删掉了 users.html 与 admin/users.html
// （用户搜索与用户管理并入统一搜索页）
// 44 -> 43：登录与注册合并到同一认证页 login.html（/register.html 为 301 重定向）
check('页面数量符合预期（43 页）', pages.length === 43, pages.length + ' 页');

for (const key of ['hasSidebar', 'hasToggle', 'hasWrapper', 'hasHeader', 'hasMainContainer', 'hasFooter']) {
  const missing = pages.filter((p) => !p[key]).map((p) => p.rel);
  check('外壳挂载点 ' + key + ' 齐全', missing.length === 0, missing.join(', '));
}

// ============================================================
// 2. 正文容器必须存在，且只能是两种之一
// ============================================================
//
// `region-content` 是全站正文的排版作用域。`showcase-content` 只出现在两个
// 板式预览页，用来加板式专属微调；它必须**同时**带 region-content，
// 否则 p/h2/a/code 的通用排版全部落空（CSS 里已用 :is() 兜住，但结构上
// 仍应一致）。

const noRegion = pages.filter((p) => !p.hasRegion).map((p) => p.rel);
check(
  '每个页面都有 .region-content',
  noRegion.length === 0,
  noRegion.length ? noRegion.join(', ') : '',
);

const showcaseOnly = pages.filter((p) => p.hasShowcase && !p.hasRegion).map((p) => p.rel);
check(
  'showcase-content 必须与 region-content 并存',
  showcaseOnly.length === 0,
  showcaseOnly.join(', '),
);

// ============================================================
// 3. 图片授权挂载点
// ============================================================
//
// js/content.js 里 injectImageLicenses() 同时 querySelector('.region-content')
// 与 getElementById('fw-license-root')，任一缺失就 return。
// 也就是说：没有 #fw-license-root 的页面，正文图片不会显示授权信息。

const noLicense = pages.filter((p) => !p.hasLicenseRoot).map((p) => p.rel);
check(
  '每个页面都有 #fw-license-root（图片授权挂载点）',
  noLicense.length === 0,
  noLicense.join(', '),
);

// ============================================================
// 4. HTML 头部一致性
// ============================================================

const noDoctype = pages.filter((p) => !p.hasDoctype).map((p) => p.rel);
check('每页都有 <!DOCTYPE html>', noDoctype.length === 0, noDoctype.join(', '));

const badLang = pages.filter((p) => p.lang !== 'zh-CN').map((p) => p.rel + '(lang=' + p.lang + ')');
check('每页 <html lang="zh-CN">', badLang.length === 0, badLang.join(', '));

// ============================================================
// 5. boot.js preset 必须是声明过的
// ============================================================

const bootSrc = readUtf8(path.join(SITE, 'js', 'boot.js'));
const presetBlock = bootSrc.slice(bootSrc.indexOf('const PRESETS = {'));
const presetEnd = presetBlock.indexOf('};');
const declared = [
  ...presetBlock.slice(0, presetEnd).matchAll(/(?:^|\n)\s{4}'?([a-z-]+)'?:\s*BASE/g),
].map((m) => m[1]);

check('boot.js 能解析出 preset 列表', declared.length >= 5, declared.join(', '));

// 静态页面的 preset 必须在声明里
const unknownPreset = pages
  .filter((p) => p.preset && !declared.includes(p.preset))
  .map((p) => p.rel + '(' + p.preset + ')');
check('所有 data-preset 都是已声明的', unknownPreset.length === 0, unknownPreset.join(', '));

const noPreset = pages.filter((p) => !p.preset).map((p) => p.rel);
check('每页都有 data-preset', noPreset.length === 0, noPreset.join(', '));

// ---- 服务端动态生成的页面也要算进来 ----
//
// 用户主页的 HTML 由 Functions 在运行时拼出来，仓库里没有对应的 .html
// 文件。只扫静态页面的话，`user` 这个 preset 看起来"无人使用"——但它
// 其实天天在用。
//
// 这条断言做两件事：
//   1. Functions 里出现的 preset 也必须已声明
//   2. 反过来，每个已声明的 preset 至少要有一个使用者（静态页或 Functions）
//      否则说明它是死代码
const FUNCTIONS_DIR = path.join(SITE, 'functions');

function walkJs(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkJs(p, out);
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

const dynamicPresets = new Set();
for (const f of walkJs(FUNCTIONS_DIR, [])) {
  const src = readUtf8(f);
  const re = /data-preset="([^"]*)"/g;
  let m;
  while ((m = re.exec(src))) dynamicPresets.add(m[1]);
}

const staticPresets = new Set(pages.map((p) => p.preset).filter(Boolean));
const usedPresets = new Set([...staticPresets, ...dynamicPresets]);

const unknownDynamic = [...dynamicPresets].filter((x) => !declared.includes(x));
check(
  'Functions 里动态生成的 data-preset 也是已声明的',
  unknownDynamic.length === 0,
  unknownDynamic.join(', '),
);

const unusedPresets = declared.filter((x) => !usedPresets.has(x));
check(
  '每个已声明的 preset 都有使用者',
  unusedPresets.length === 0,
  unusedPresets.length ? '无人使用：' + unusedPresets.join(', ') : '',
);

// ============================================================
// 5b. preset 里列的每个模块都必须真实存在
// ============================================================
//
// 上面几条只校验「preset 名声明过」「有使用者」，不校验它列出的文件在不在。
// 而 boot.js 是用 document.write 同步插入这些路径的 —— 少一个文件、或者
// 文件改名后忘了同步，结果都是：
//
//   · 那个模块静默不加载
//   · 依赖它注册的东西（面板、卡片）静默不工作
//   · 浏览器控制台只有一条 404，页面结构看起来完全正常
//
// 拆 user-page.js 时差点踩这个：模块清单是手写的 15 条路径。

{
  // 收集 boot.js 里所有路径字面量：BASE / PAGE_ACTIONS / USER_PAGE
  // 以及 PRESETS 里内联的那些。统一用「字符串字面量里以 /js/ 开头」来抓，
  // 不依赖某段代码的具体形态。
  const bootSrc = readUtf8(path.join(SITE, 'js', 'boot.js'));
  const paths = new Set();
  for (const m of bootSrc.matchAll(/'(\/js\/[^']+)'/g)) paths.add(m[1]);

  const missing = [];
  for (const rel of paths) {
    const abs = path.join(SITE, rel.replace(/^\//, ''));
    if (!fs.existsSync(abs)) missing.push(rel);
  }

  check(
    'boot.js 引用的模块全部存在',
    missing.length === 0,
    missing.length ? '缺失：' + missing.join(', ') : paths.size + ' 个路径',
  );

  // 反过来：js/user-page/ 下的模块是否都在清单里？
  // 拆完模块后新增一个文件却忘了加进 USER_PAGE，那个模块就是死代码。
  const pageDir = path.join(SITE, 'js', 'user-page');
  if (fs.existsSync(pageDir)) {
    const listed = new Set();
    // 清单里的写法是 '/js/user-page/context.js'，取出 user-page/ 之后的部分
    for (const m of bootSrc.matchAll(/'\/js\/user-page\/([^']+)'/g)) listed.add(m[1]);

    const onDisk = [];
    const walk = (d, prefix) => {
      for (const f of fs.readdirSync(d)) {
        const p = path.join(d, f);
        if (fs.statSync(p).isDirectory()) walk(p, prefix + f + '/');
        else if (f.endsWith('.js')) onDisk.push(prefix + f);
      }
    };
    walk(pageDir, '');

    const unlisted = onDisk.filter((rel) => !listed.has(rel));
    check(
      'js/user-page/ 下的模块都进了 USER_PAGE 清单',
      unlisted.length === 0,
      unlisted.length ? '未登记：' + unlisted.join(', ') : onDisk.length + ' 个模块',
    );
  }
}

// ============================================================
// 6. 编码：不能有 BOM
// ============================================================
//
// 带 BOM 的 HTML 会让 <!DOCTYPE> 跑到字节 3 之后，触发怪异模式；
// 拼接进 CSS/JS 时更是直接语法错误。

const withBom = files.filter(function (f) {
  const b = fs.readFileSync(f);
  return b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;
});
check(
  '没有带 BOM 的 HTML',
  withBom.length === 0,
  withBom.map((f) => path.relative(SITE, f)).join(', '),
);

// ============================================================
// 7. 不得引用被 CSP 拦截的外部脚本
// ============================================================
//
// _headers 的 script-src 只允许 'self' 与 challenges.cloudflare.com。
// 引 unpkg 之类的脚本会被浏览器直接拒绝——是死引用，删掉或改为自托管。

const headersSrc = fs.readFileSync(path.join(SITE, '_headers'), 'utf8');
const scriptSrc = (headersSrc.match(/script-src([^;]*);/) || [])[1] || '';
const selfOnly = !/https?:\/\//.test(scriptSrc.replace(/https:\/\/challenges\.cloudflare\.com/g, ''));

if (selfOnly) {
  const external = [];
  for (const p of pages) {
    const re = /<script[^>]*src="(https?:\/\/[^"]+)"/g;
    let m;
    while ((m = re.exec(p.src))) {
      const url = m[1];
      if (url.indexOf('challenges.cloudflare.com') !== -1) continue;
      if (url.indexOf('127.0.0.1') !== -1) continue;
      external.push(p.rel + ' → ' + url);
    }
  }
  check(
    '没有引用会被 CSP 拦截的外部脚本',
    external.length === 0,
    external.join(', '),
  );
}

// ============================================================
// 8. 正文容器类必须出现在 CSS 的 :is() 排版规则里
// ============================================================
//
// 新增一种正文容器类名时，只改 HTML 不改 CSS，正文就会没有排版。
// 这条把两者绑在一起。

const cssSrc = readUtf8(path.join(SITE, 'css', 'common.css'));
const contentClasses = ['region-content', 'showcase-content'];
for (const cls of contentClasses) {
  const used = pages.some((p) => p.body.indexOf(cls) !== -1);
  if (!used) continue;
  // 至少要有段落与链接的排版规则
  const pRule = new RegExp(':is\\([^)]*' + cls + '[^)]*\\)\\s*p\\s*\\{');
  const aRule = new RegExp(':is\\([^)]*' + cls + '[^)]*\\)\\s*a\\s*\\{');
  const plainRule = new RegExp('\\.' + cls + '\\s+p\\s*\\{');
  const plainARule = new RegExp('\\.' + cls + '\\s+a\\s*\\{');
  const hasP = pRule.test(cssSrc) || plainRule.test(cssSrc);
  const hasA = aRule.test(cssSrc) || plainARule.test(cssSrc);
  check(
    '正文类 .' + cls + ' 有段落与链接排版规则',
    hasP && hasA,
    'p=' + hasP + ' a=' + hasA,
  );
}

// ============================================================
// 汇总
// ============================================================

console.log('\n通过 ' + (failures === 0 ? '全部' : '有 ' + failures + ' 项失败'));
if (failures) process.exitCode = 1;
