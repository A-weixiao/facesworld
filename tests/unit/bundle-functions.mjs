// 模拟 Pages Functions 打包
//
// Pages 用 esbuild 把 functions/ 下每个入口单独 bundle 一次。这里做同一件事：
// 把每个 .js 当作入口跑一遍 build（只解析不写盘），任何解析/语法错误都会
// 立刻暴露。
//
// 存在的理由：真机上构建失败的表现是"站点看起来正常但新提交都不生效"，
// 排查成本极高（本轮先怀疑了缓存、CDN、部署排队，最后才看到构建日志）。
// 本地花两秒跑一遍，比事后从线上倒推便宜得多。
//
// 用法：node tests/unit/bundle-functions.mjs

import * as esbuild from 'esbuild';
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
    else if (entry.name.endsWith('.js')) out.push(p);
  }
  return out;
}

const entries = walk(FUNCTIONS, []);
let failed = 0;

for (const entry of entries) {
  const rel = path.relative(ROOT, entry).replace(/\\/g, '/');
  try {
    await esbuild.build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'neutral',
      target: 'es2022',
      // Pages 的运行时环境：D1 / KV / HTMLRewriter 等都是注入的全局
      external: [],
      logLevel: 'silent',
    });
  } catch (e) {
    failed++;
    const msg = e.errors && e.errors.length
      ? e.errors.map(function (x) {
          return (x.location ? x.location.file + ':' + x.location.line + '  ' : '') + x.text;
        }).join('\n        ')
      : String(e.message || e);
    console.log('FAIL  ' + rel + '\n        ' + msg);
  }
}

if (failed === 0) {
  console.log('PASS  ' + entries.length + ' 个函数入口全部可打包');
} else {
  console.log('\n' + failed + ' / ' + entries.length + ' 个入口打包失败');
  process.exitCode = 1;
}
