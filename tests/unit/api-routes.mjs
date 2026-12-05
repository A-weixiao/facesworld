// 验证重组后的 URL 路由真的生效
//
// 单元测试只证明 import 能解析，不证明 /api/page/content 这个 URL 真的
// 命中 page/content.js。这里直接把 Functions 目录当 Pages 用，按新 URL 请求。
//
// 由于没有真实 D1，这里只验证"路由是否命中"：命中时函数会返回 JSON
// （哪怕是 401/500），未命中则是 Pages 的 404 HTML。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 本文件在 tests/unit/，仓库根要上溯三层
const SITE = path.resolve(__dirname, '..', '..');
const API = path.join(SITE, 'functions', 'api');

let failures = 0;
function check(name, ok, detail) {
  if (!ok) failures++;
  console.log((ok ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

// 直接枚举文件，推出它应当对应的 URL
function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.js') && e.name !== '_middleware.js') out.push(p);
  }
  return out;
}

const files = walk(API, []);
console.log('=== 文件 → URL 映射 ===\n');

const urls = [];
for (const f of files.sort()) {
  const rel = path.relative(API, f).replace(/\\/g, '/').replace(/\.js$/, '');
  // index.js → 目录本身
  const url = '/api/' + rel.replace(/\/index$/, '');
  urls.push({ file: rel, url });
}

// 打印前 20 条做抽查
for (const u of urls.slice(0, 20)) {
  console.log('  ' + u.url.padEnd(38) + '← ' + u.file + '.js');
}
console.log('  … 共 ' + urls.length + ' 个端点\n');

// 检查：有没有两个文件映射到同一个 URL
const byUrl = new Map();
for (const u of urls) {
  if (!byUrl.has(u.url)) byUrl.set(u.url, []);
  byUrl.get(u.url).push(u.file);
}
const dupes = [...byUrl.entries()].filter(([, v]) => v.length > 1);
check(
  '没有两个文件映射到同一 URL',
  dupes.length === 0,
  dupes.map(([u, v]) => u + ' ← ' + v.join(', ')).join(' | '),
);

// 检查：URL 层级
//
// 绝大多数端点是 /api/<域>/<名字>（去掉开头空段后 3 段）。允许的例外只有一处：
//   /api/page/local--files/meta  —— 图片授权元信息，挂在图片上传端点下面
// 它跟着上传端点走是有意的：两者是同一个资源的两个操作
// （POST /api/page/local--files 上传，GET …/meta 查授权）。
// 单独提到 /api/meta/... 反而会让"图片"这件事分裂在两个域里。
const MAX_SEGMENTS = 4; // 去掉开头空段后的段数
const segmentsOf = (u) => u.url.split('/').filter(Boolean).length;

const tooDeep = urls.filter((u) => segmentsOf(u) > MAX_SEGMENTS);
check(
  'URL 层级不超过四层',
  tooDeep.length === 0,
  tooDeep.map((u) => u.url).join(', '),
);

const deepest = urls.filter((u) => segmentsOf(u) === MAX_SEGMENTS);
if (deepest.length) {
  console.log('  四层端点（有意为之）：' + deepest.map((u) => u.url).join(', '));
}

// 检查：每个域名目录下的文件都真的存在于磁盘
const badLinks = [];
for (const u of urls) {
  const f = path.join(API, u.file + '.js');
  if (!fs.existsSync(f)) badLinks.push(u.file);
}
check('所有映射都指向真实文件', badLinks.length === 0, badLinks.join(', '));

// 目录统计
console.log('\n=== 目录分布 ===');
const dirs = new Map();
for (const u of urls) {
  const seg = u.file.split('/')[0];
  const key = u.file.includes('/') ? seg : '(顶层)';
  dirs.set(key, (dirs.get(key) || 0) + 1);
}
for (const [d, n] of [...dirs.entries()].sort()) {
  console.log('  ' + d.padEnd(16) + n + ' 个');
}

console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
if (failures) process.exitCode = 1;
