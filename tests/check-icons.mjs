// 验证图标白名单：所有实际存在的图标文件都必须命中 COMMON
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'E:/GitHub/facesworld';

const src = new TextDecoder('utf-8', { fatal: true }).decode(
  fs.readFileSync(path.join(ROOT, 'functions/_middleware.js')),
);
const m = src.match(/const COMMON =\s*\n?\s*(\/\^[\s\S]*?\/);/);
if (!m) {
  console.error('抽不出 COMMON 正则');
  process.exit(1);
}
const COMMON = eval(m[1]);

let failures = 0;
function check(name, cond, detail) {
  if (!cond) failures++;
  console.log((cond ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

// ============================================================
// 1. 根目录真实存在的图标文件，全部必须命中
// ============================================================
//
// 这一条是核心：白名单写漏的后果是"子站上这个文件 404"，
// 而根目录能不能访问看不出来 —— 必须逐文件断言。

const iconFiles = fs
  .readdirSync(ROOT)
  .filter((f) => /^(favicon|apple-touch-icon|android-chrome)/.test(f));

console.log('根目录图标文件：' + iconFiles.join(', ') + '\n');

for (const f of iconFiles) {
  check('/' + f + ' 命中白名单', COMMON.test('/' + f), COMMON.test('/' + f) ? '' : '子站上会被重写成 /sandbox' + f + ' 而 404');
}

// manifest 必须命中 —— 它引用图标，自身被重写的话图标全废
check('/site.webmanifest 命中白名单', COMMON.test('/site.webmanifest'));

// ============================================================
// 2. 被删除的文件不该再出现（防止反向冗余）
// ============================================================

for (const gone of ['favicon-32x32.png', 'favicon-16x16.png', 'favicon.ico']) {
  check('根目录确实没有 ' + gone, !fs.existsSync(path.join(ROOT, gone)));
}

// ============================================================
// 3. 兜底：将来有人补 .ico 也该命中
// ============================================================

check('/favicon.ico 命中白名单（兜底分支）', COMMON.test('/favicon.ico'));

// ============================================================
// 4. 不该放行的路径（防止正则写宽了）
// ============================================================

const mustNotMatch = [
  '/sandbox/favicon.svg',
  '/admin/review.html',
  '/drafts/x.html',
  '/favicon.svg/../../etc/passwd',
];
for (const p of mustNotMatch) {
  check('不应命中：' + p, !COMMON.test(p));
}

// ============================================================
// 5. 源码里不再引用已删除的图标
// ============================================================

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'tests' || e.name === '.git') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (/\.(js|html)$/.test(e.name)) out.push(p);
  }
  return out;
}

const dangling = [];
for (const f of walk(ROOT)) {
  const t = fs.readFileSync(f, 'utf8');
  const re = /favicon-(32x32|16x16)\.png|favicon\.ico/g;
  const lines = t.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(\/\/|\*)/.test(lines[i])) continue;
    if (re.test(lines[i])) dangling.push(path.relative(ROOT, f) + ':' + (i + 1));
    re.lastIndex = 0;
  }
}
check('没有指向已删除图标的引用', dangling.length === 0, dangling.slice(0, 5).join(', '));

console.log('\n' + (failures === 0 ? '全部通过' : '失败 ' + failures + ' 项'));
process.exitCode = failures === 0 ? 0 : 1;
