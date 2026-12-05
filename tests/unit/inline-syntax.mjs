// 全部内联脚本的语法与基础健康检查
//
// 语法错误会让整页 JS 停摆，而且 HTML 本身不会报错 —— 只有打开页面才看得见。
// 这里把每个内联脚本抽出来单独跑 node --check。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');
const TMP = path.join(SITE, '_tmp_inline_check.js');

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (/node_modules|[\\/](drafts|local--files|\.git)[\\/]/.test(p)) continue;
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

const files = walk(SITE, []).sort();
let checked = 0;
let failed = 0;

for (const f of files) {
  const rel = path.relative(SITE, f).replace(/\\/g, '/');
  const html = new TextDecoder('utf-8').decode(fs.readFileSync(f));
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)];

  for (let i = 0; i < scripts.length; i++) {
    const src = scripts[i][1];
    if (!src.trim()) continue;
    checked++;
    fs.writeFileSync(TMP, src, 'utf8');
    try {
      execFileSync(process.execPath, ['--check', TMP], { stdio: 'pipe' });
    } catch (e) {
      failed++;
      const msg = String(e.stderr || e.message)
        .split('\n')
        .filter((l) => l.includes('Error') || l.includes('^^^'))
        .slice(0, 2)
        .join(' ');
      console.log('FAIL  ' + rel + ' 第 ' + (i + 1) + ' 段');
      console.log('      ' + msg.slice(0, 140));
    }
  }
}

fs.rmSync(TMP, { force: true });

console.log('\n检查 ' + checked + ' 段内联脚本，失败 ' + failed + ' 段');
if (failed) process.exitCode = 1;
