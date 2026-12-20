// 宿主数据契约的回归
//
// 对应 docs/host-data-contract.md。这份文档记录的是几个"错了不报错"的约定：
//
//   1. 注入必须排在 boot.js 之前     —— 错了面板静默不绑
//   2. 不要重复引 user-page.js       —— 错了面板绑两遍
//   3. 字段名必须两边对得上           —— 错了读到 undefined
//   4. 有字段注入了但没人读           —— 文档必须如实记录
//
// 第 4 条是这份文档最有价值的部分：静态搜索找不到 `notifyLike` 的读者
// （它是动态 key 读取），很容易被误判成死字段。所以这里把"谁读、怎么读"
// 一并钉住，避免以后有人照着"搜不到就删"的直觉清掉活代码。
//
// 用法：node tests/unit/host-data-contract.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, readDirContents } from '../_lib/read-source.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');

let bad = 0;
function check(name, ok, detail) {
  if (!ok) bad++;
  console.log((ok ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

const tpl = readFile('functions/users/[uid].js');
const doc = readFile('docs/host-data-contract.md');

// ============================================================
// 1. 注入位置
// ============================================================

{
  const lines = tpl.split(/\r?\n/);
  let dataLine = -1;
  let bootLine = -1;
  let dupRefs = 0;

  lines.forEach((l, i) => {
    if (dataLine < 0 && /window\.fw\.userPageData\s*=/.test(l)) dataLine = i + 1;
    if (bootLine < 0 && /src="\/js\/boot\.js(\?[^"]*)?"/.test(l)) bootLine = i + 1;
    if (/src="\/js\/user-page\.js"/.test(l)) dupRefs++;
  });

  check('注入了 userPageData', dataLine > 0, '第 ' + dataLine + ' 行');
  check('页面引了 boot.js', bootLine > 0, '第 ' + bootLine + ' 行');
  check('★ 数据注入在 boot.js 之前', dataLine > 0 && bootLine > 0 && dataLine < bootLine,
    '数据@' + dataLine + ' boot@' + bootLine);
  check('★ 没有重复引 user-page.js', dupRefs === 0, dupRefs + ' 处');

  // window.fw 必须先初始化，否则注入那行自己就抛错
  const fwInit = /window\.fw\s*=\s*window\.fw\s*\|\|\s*\{\}/.test(tpl);
  check('注入前初始化了 window.fw', fwInit);
}

// ============================================================
// 2. 注入字段 vs 文档
// ============================================================

const injected = (() => {
  const s = tpl.indexOf('window.fw.userPageData = ');
  const e = tpl.indexOf('};</script>', s);
  return [...tpl.slice(s, e).matchAll(/^\s{4}(\w+):/gm)].map((m) => m[1]);
})();

check('注入字段数不少于 14', injected.length >= 14, injected.length + ' 个');

// 文档每个字段都要提到
{
  const missing = injected.filter((k) => !doc.includes('`' + k + '`') && !doc.includes(k));
  check('文档覆盖了全部注入字段', missing.length === 0, missing.join(', '));
}

// ============================================================
// 3. 动态 key 读取的字段必须在文档里被说明
// ============================================================
//
// notifyLike / notifyReply / notifyMention 是通过 bindNotifySelect 的
// 第二参数传进去、再用 data[key] 取的。静态搜 `notifyLike` 只能搜到那一处
// 调用参数，很容易被当成"没人用"。文档里必须写明这一点。
{
  const notifySrc = readFile('js/user-page/settings/notify.js');
  const keys = [...notifySrc.matchAll(/bindNotifySelect\([^)]*'(\w+)'\s*,\s*'(\w+)'/g)].map(
    (m) => m[2],
  );
  check('notify 用动态 key 读取', keys.length === 3, keys.join(', '));

  const usesDynamic = /data\[key\]/.test(notifySrc);
  check('确实是 data[key] 而非固定字段名', usesDynamic);
  check('文档说明了动态 key 这件事', /动态取|data\[key\]/.test(doc));
}

// ============================================================
// 4. 死字段必须在文档里声明为"没人读"
// ============================================================
//
// emailBound / emailCount / emailMasked 注入了但前端不读（邮箱状态改由
// bootstrap 下发）。文档必须如实说，否则以后有人会以为改了会生效。
{
  const dead = ['emailBound', 'emailCount', 'emailMasked'];

  // 真的没人从 userPageData 读。注意要排除注入处自身，
  // 以及 bootstrap 那边同名但在别的对象上的字段。
  const userPageSources = [
    ...readDirContents('js/user-page'),
    readFile('js/user-page.js'),
  ].join('\n');

  for (const k of dead) {
    const readFromData =
      new RegExp('ctx\\.data\\.' + k + '\\b').test(userPageSources) ||
      new RegExp('\\bdata\\.' + k + '\\b').test(userPageSources);
    check('确认 ' + k + ' 没有前端读者', !readFromData);

    check('文档把 ' + k + ' 标注为死字段', new RegExp('死字段|没人读|没有任何前端代码读取').test(doc) && doc.includes(k));
  }

  // 它们确实还在注入（如果哪天删了，文档的"死字段"一节要跟着改）
  check('死字段仍被注入（文档描述与代码一致）',
    dead.every((k) => injected.indexOf(k) !== -1));
}

// ============================================================
// 5. 字段名映射：tab_size → tabSize
// ============================================================

{
  check('服务端读 tab_size', /user\.tab_size/.test(tpl));
  check('注入字段叫 tabSize', injected.indexOf('tabSize') !== -1);
  check('文档记录了这次映射', /tab_size/.test(doc) && /tabSize/.test(doc));

  // bio_css 是唯一没转驼峰的例外，文档要写明
  check('bio_css 保持原样', injected.indexOf('bio_css') !== -1);
  check('文档说明了 bio_css 是例外', /bio_css/.test(doc));
}

// ============================================================
// 6. hydrate 是唯一的读取入口
// ============================================================
//
// 各面板不该自己去翻 window.fw.userPageData —— 那样字段名会散落各处。
{
  const ctxSrc = readFile('js/user-page/context.js');
  check('context.js 提供 hydrate', /function hydrate\(\)/.test(ctxSrc));
  check('hydrate 读 window.fw.userPageData', /window\.fw\.userPageData/.test(ctxSrc));

  // 除 context.js 与入口外，别的模块不该直接碰 userPageData
  const offenders = [];
  const dir = path.join(SITE, 'js', 'user-page');
  const walk = (d) => {
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) {
        walk(p);
        continue;
      }
      if (!f.endsWith('.js') || f === 'context.js') continue;
      const src = fs.readFileSync(p, 'utf8');
      // 注释里提到不算
      const code = src
        .split('\n')
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
        .join('\n');
      if (/window\.fw\.userPageData/.test(code)) offenders.push(f);
    }
  };
  walk(dir);
  check('各面板不直接读 userPageData（都走 ctx）', offenders.length === 0, offenders.join(', '));
}

console.log('\n' + (bad === 0 ? '全部通过' : bad + ' 项失败'));
if (bad) process.exitCode = 1;
