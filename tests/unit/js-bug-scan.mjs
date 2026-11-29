// 前端 JS 缺陷扫描
//
// 找的是静态分析能确认的一类问题，不是替你通读代码。每条都要求
// "能在代码里指出确切位置"，避免噪声。
//
// 用法：node tests/unit/js-bug-scan.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');
const JS = path.join(SITE, 'js');
const SKIP = /[\\/]vendor[\\/]/;

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (SKIP.test(p)) continue;
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

const files = walk(JS, []).sort();
const findings = [];

function report(file, line, kind, msg) {
  findings.push({ file: path.relative(SITE, file).replace(/\\/g, '/'), line, kind, msg });
}

/** 逐行扫描，便于报位置。 */
function lines(file) {
  return new TextDecoder('utf-8').decode(fs.readFileSync(file)).split('\n');
}

// ============================================================
// 1. getElementById / querySelector 结果未判空就取属性
// ============================================================
//
// 只报"同一函数内、紧邻几行、没有 if 保护"的情况，避免误报。

for (const file of files) {
  const L = lines(file);
  for (let i = 0; i < L.length; i++) {
    const m = L[i].match(/(?:const|let|var)\s+(\w+)\s*=\s*document\.getElementById\(\s*['"]([^'"]+)['"]/);
    if (!m) continue;
    const varName = m[1];
    const id = m[2];
    // 往后看 6 行：如果直接 .value / .textContent / .addEventListener 而没有判空
    let guarded = false;
    let used = null;
    for (let j = i + 1; j < Math.min(i + 7, L.length); j++) {
      const line = L[j];
      if (new RegExp('if\\s*\\(\\s*!?' + varName + '\\b').test(line)) {
        guarded = true;
        break;
      }
      const use = line.match(new RegExp('\\b' + varName + '\\.(value|textContent|innerHTML|addEventListener|classList|style|checked|disabled)'));
      if (use && !used) {
        used = { line: j + 1, what: use[1] };
        break;
      }
    }
    if (used && !guarded) {
      report(file, used.line, 'null-deref', "getElementById('" + id + "') 的返回值 " + varName + ' 未判空就访问 .' + used.what);
    }
  }
}

// ============================================================
// 2. fetch 之后没有 .catch
// ============================================================
//
// 未捕获的 reject 会在控制台报错，且用户看不到任何反馈。

for (const file of files) {
  const L = lines(file);
  for (let i = 0; i < L.length; i++) {
    if (!/\bfetch\s*\(/.test(L[i])) continue;
    // 往后看 25 行找 .catch / try-catch
    let caught = false;
    for (let j = i; j < Math.min(i + 26, L.length); j++) {
      if (/\.catch\s*\(/.test(L[j])) {
        caught = true;
        break;
      }
      if (/^\s*\}\s*catch\s*\(/.test(L[j])) {
        caught = true;
        break;
      }
    }
    // 若在 await + try 里也算
    if (!caught) {
      // 往回看 8 行有没有 try
      for (let j = Math.max(0, i - 8); j < i; j++) {
        if (/\btry\s*\{/.test(L[j])) {
          caught = true;
          break;
        }
      }
    }
    if (!caught) {
      report(file, i + 1, 'uncaught-fetch', 'fetch 调用后没有 .catch，也没有包在 try/catch 里');
    }
  }
}

// ============================================================
// 3. innerHTML 拼接未转义的用户数据
// ============================================================
//
// 报"innerHTML = ... ${变量}" 而该变量附近没有 esc( / escapeHtml( 的情况。
// 这是 XSS 的典型形态。

for (const file of files) {
  const L = lines(file);
  for (let i = 0; i < L.length; i++) {
    const line = L[i];
    if (!/innerHTML\s*=/.test(line)) continue;
    // 同一行里带模板插值
    const interpolations = [...line.matchAll(/\$\{([^}]+)\}/g)];
    if (!interpolations.length) continue;
    for (const it of interpolations) {
      const expr = it[1].trim();
      // 已被 esc/escapeAttr/encodeURI 包住的跳过
      if (/^(esc|escapeAttr|escapeHtml|encodeURI|encodeURIComponent|String|Number|Math\.)/.test(expr)) continue;
      // 纯字面量、纯三元且分支都包了 esc 的跳过
      if (/^['"]/.test(expr)) continue;
      // 只报"看起来是用户数据"的：record./resp./data./user. 等
      if (/(record|resp|data|user|page|comment|item|msg|author)\b/i.test(expr)) {
        report(file, i + 1, 'xss-risk', 'innerHTML 插入了可能未转义的值：${' + expr + '}');
      }
    }
  }
}

// ============================================================
// 4. addEventListener 注册在会被 innerHTML 重建的元素上
// ============================================================
//
// 这类问题的表现是"第一次能点，重渲染后失效"。静态很难判定，
// 只报"先 innerHTML= 再对 querySelector 结果绑定"的邻近模式。

// ============================================================
// 5. 定时器未清理
// ============================================================

for (const file of files) {
  const L = lines(file);
  let hasSetInterval = false;
  let hasClear = false;
  for (const line of L) {
    if (/setInterval\s*\(/.test(line)) hasSetInterval = true;
    if (/clearInterval\s*\(/.test(line)) hasClear = true;
  }
  if (hasSetInterval && !hasClear) {
    report(file, 0, 'leak-timer', '用了 setInterval 但全文没有 clearInterval');
  }
}

// ============================================================
// 6. 重复的事件监听（同一元素同一事件多次 addEventListener）
// ============================================================

for (const file of files) {
  const L = lines(file);
  const seen = new Map();
  for (let i = 0; i < L.length; i++) {
    const m = L[i].match(/(\w+)\.addEventListener\(\s*['"](\w+)['"]/);
    if (!m) continue;
    const key = m[1] + ':' + m[2];
    if (seen.has(key)) {
      // 同一文件内同一元素同一事件注册两次，且不是在循环里（缩进相同的独立语句）
      const prev = seen.get(key);
      if (Math.abs(i - prev) > 3) {
        report(file, i + 1, 'dup-listener', m[1] + ' 的 ' + m[2] + ' 监听重复注册（上一次在第 ' + (prev + 1) + ' 行）');
      }
    } else {
      seen.set(key, i);
    }
  }
}

// ============================================================
// 输出
// ============================================================

const byKind = new Map();
for (const f of findings) {
  if (!byKind.has(f.kind)) byKind.set(f.kind, []);
  byKind.get(f.kind).push(f);
}

console.log('扫描 ' + files.length + ' 个前端 JS 文件\n');

const ORDER = ['null-deref', 'uncaught-fetch', 'xss-risk', 'leak-timer', 'dup-listener'];
for (const kind of ORDER) {
  const list = byKind.get(kind);
  if (!list || !list.length) continue;
  console.log('=== ' + kind + '（' + list.length + ' 处）===');
  for (const f of list) {
    console.log('  ' + (f.file + ':' + f.line).padEnd(42) + f.msg);
  }
  console.log('');
}

if (!findings.length) console.log('未发现静态可判定的问题。');
