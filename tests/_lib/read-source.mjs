// 测试共用：读源码，容忍文件被拆分。
//
// ── 为什么需要这个 ───────────────────────────────────────────
//
// 很多测试的断言是"契约"层面的：模板里的 id 有没有对应绑定、
// 某个接口有没有被调用、某段提示文案在不在。这些断言关心的是
// **行为**，不是"代码写在哪个文件里"。
//
// 但只要代码被拆分（user-page.js → 14 个模块、extension.ts → 3 个、
// Program.cs → 11 个），所有 `readFileSync('js/xxx.js')` 都会扑空，
// 测试变红，而代码其实完全正确。
//
// 这个模块提供两种读法：
//
//   readFile(rel)            读单个文件，找不到就抛错（原样保留）
//   readWithSiblings(rel)    读 rel，找不到就退而读它同名的目录
//                            例如 js/user-page.js → js/user-page/*.js
//   readDirContents(relDir)  读整个目录（递归）
//
// 约定：**只有当断言语义上是"整个模块的源码"时才用后面两个**。
// 如果你的断言确实在检查某个具体文件里的具体实现，继续用 readFile，
// 让它在文件搬走时变红是正确的 —— 那种情况你本来就该去看一眼。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SITE = path.resolve(HERE, '..', '..');

/** 绝对路径。rel 相对站点根，可带前导斜杠。 */
export function abs(rel) {
  return path.join(SITE, rel.replace(/^\/+/, ''));
}

/** 读单个文件。不存在则抛错 —— 与直接 readFileSync 行为一致。 */
export function readFile(rel) {
  return fs.readFileSync(abs(rel), 'utf8');
}

/** 递归收集目录下所有 .js，按路径排序保证稳定。 */
export function readDirContents(relDir) {
  const root = abs(relDir);
  if (!fs.existsSync(root)) return [];
  const out = [];
  const walk = (d) => {
    for (const f of fs.readdirSync(d).sort()) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.js')) out.push(fs.readFileSync(p, 'utf8'));
    }
  };
  walk(root);
  return out;
}

/**
 * 读一个可能已被拆分的模块。
 *
 *   存在 js/user-page.js 且同时存在 js/user-page/  → 两者都读
 *   只剩 js/user-page.js                          → 只读它
 *   只剩 js/user-page/                            → 只读目录
 *
 * 两种都读是有意为之：入口文件里可能还有值得断言的东西（比如它是否
 * 按序调度各面板），而实现搬到了子目录里。漏掉入口会让断言失效。
 */
export function readWithSiblings(rel) {
  const file = abs(rel);
  const dir = abs(rel.replace(/\.js$/, ''));

  const parts = [];
  if (fs.existsSync(file)) parts.push(fs.readFileSync(file, 'utf8'));
  if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
    parts.push(...readDirContents(rel.replace(/\.js$/, '')));
  }

  if (parts.length === 0) {
    throw new Error('既没有 ' + rel + ' 也没有 ' + rel.replace(/\.js$/, '') + '/');
  }
  return parts.join('\n');
}
