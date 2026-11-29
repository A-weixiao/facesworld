// 构建前置检查：functions/ 里的相对 import 是否都能解析
//
// 由来：线上部署连续挂在同一个错误上——
//
//   Could not resolve "../_lib/auth.js"
//     api/downloads/enabled-css.js:17
//
// 文件在 functions/api/downloads/ 下，`../_lib/` 只上溯到 functions/api/，
// 而 _lib 在 functions/ 下，所以那条 import 永远解析不到。
//
// 代价特别大：Pages 构建失败时会**保留上一个成功部署**，站点看起来一切
// 正常，只是所有新提交都没上线。这类"静默停更"很难被发现——本轮就是先
// 怀疑缓存、CDN、部署卡住，最后才从构建日志里看到真正原因。
//
// 本地 esbuild/浏览器都跑不到这条路径（没有 import 它的入口），所以只能
// 靠静态扫描。跑法：node tests/unit/check-function-imports.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const FUNCTIONS = path.join(ROOT, 'functions');

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) out.push(p);
  }
  return out;
}

/** 抽出所有 `from './x.js'` 与 `import('./x.js')` 的相对说明符。 */
function relativeSpecifiers(src) {
  const out = [];

  // 静态 import / export-from
  const staticRe = /(?:import|export)[^;'"`]*?from\s*['"]([^'"]+)['"]/g;
  let m;
  while ((m = staticRe.exec(src))) out.push({ spec: m[1], index: m.index });

  // 裸 import './x.js'（无 from）
  const bareRe = /import\s+['"]([^'"]+)['"]/g;
  while ((m = bareRe.exec(src))) out.push({ spec: m[1], index: m.index });

  // 动态 import()
  const dynRe = /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = dynRe.exec(src))) out.push({ spec: m[1], index: m.index });

  return out.filter(function (x) {
    return x.spec.startsWith('.');
  });
}

/** 行号，用于报错定位。 */
function lineOf(src, index) {
  return src.slice(0, index).split('\n').length;
}

let failures = 0;

function fail(msg) {
  failures++;
  console.log('FAIL  ' + msg);
}

function ok(msg) {
  console.log('PASS  ' + msg);
}

// ============================================================
// 1. 全部相对 import 可解析
// ============================================================

const files = walk(FUNCTIONS, []);
let checked = 0;
let broken = 0;

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  for (const ref of relativeSpecifiers(src)) {
    checked++;
    const target = path.resolve(path.dirname(file), ref.spec);
    if (!fs.existsSync(target)) {
      broken++;
      const rel = path.relative(ROOT, file).replace(/\\/g, '/');
      fail(rel + ':' + lineOf(src, ref.index) + "  无法解析 '" + ref.spec + "'");
    }
  }
}

if (broken === 0) {
  ok(files.length + ' 个函数文件里的 ' + checked + ' 条相对 import 全部可解析');
}

// ============================================================
// 2. _lib 里的模块不能反向 import 上层目录
// ============================================================
//
// _lib 是被所有人依赖的叶子层。它一旦 import 了 ../api/... 之类的上层
// 模块，就会出现循环依赖与打包顺序问题，而 esbuild 对循环依赖不一定报错。
//
// 说明：语法错误不在这里查 —— 由 bundle-functions.mjs 真正跑一遍 esbuild
// 来兜，那比逐文件做语法解析更接近部署时的真实行为。

// ============================================================
// 3. _lib 里的模块不能反向 import 上层目录
// ============================================================
//
// _lib 是被所有人依赖的叶子层。它一旦 import 了 ../api/... 之类的上层
// 模块，就会出现循环依赖与打包顺序问题，而 esbuild 对循环依赖不一定报错。

const libDir = path.join(FUNCTIONS, '_lib');
if (fs.existsSync(libDir)) {
  let upward = 0;
  for (const file of walk(libDir, [])) {
    const src = fs.readFileSync(file, 'utf8');
    for (const ref of relativeSpecifiers(src)) {
      // 从 _lib/ 出发，'./x' 与 '\_lib/x' 的跳转都不该出现
      const resolved = path.resolve(path.dirname(file), ref.spec);
      if (!resolved.startsWith(libDir) && !resolved.startsWith(FUNCTIONS + path.sep)) {
        continue;
      }
      if (!resolved.startsWith(libDir)) {
        upward++;
        const rel = path.relative(ROOT, file).replace(/\\/g, '/');
        fail(rel + " 依赖了 _lib 之外的模块 '" + ref.spec + "'（_lib 应是叶子层）");
      }
    }
  }
  if (upward === 0) ok('_lib 内没有反向依赖上层模块');
}

console.log('\n通过 ' + (failures === 0 ? '全部' : '有 ' + failures + ' 项失败'));
if (failures) process.exitCode = 1;
