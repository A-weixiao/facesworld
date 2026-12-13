// 复核 docs/sandbox-creator-flow.md 里的事实性断言：逐条回到源码验证
//
// 这份文档是给创作者看的操作流程，最容易出的错是"写了一条实际不存在的
// 步骤"。所以这里把每个环节的关键事实钉在源码上：
// 页面在哪、按钮在不在、上限是多少、审核走哪条路。
//
// 只做**事实**校验，不校验措辞。
//
// 用法：node --test tests/unit/sandbox-creator-flow.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');
const DOC = path.join(SITE, 'docs', 'sandbox-creator-flow.md');
const doc = fs.readFileSync(DOC, 'utf8');

let bad = 0;
function check(name, ok, detail) {
  if (!ok) bad++;
  console.log((ok ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

const read = (rel) => fs.readFileSync(path.join(SITE, rel), 'utf8');

// ---- 1. 文档存在且章节齐全 ----
{
  check('文档存在', fs.existsSync(DOC));
  for (const h of [
    '# 一、全局地图',
    '# 二、阶段 1：进入沙盒站',
    '# 三、阶段 2：新建草稿',
    '# 四、阶段 3A：写 HTML 正文',
    '# 五、阶段 3B：写板式 CSS',
    '# 六、阶段 4：图片',
    '# 七、阶段 5：提交审核与上线',
    '# 八、全流程检查清单',
    '# 九、常见困惑',
  ]) {
    check('含章节「' + h.slice(0, 24) + '」', doc.includes(h));
  }
}

// ---- 2. 正文两条路：浏览器内小改 + 桌面应用完整编辑 ----
{
  const ed = read('editor.html');
  // 编辑器页仍然是"下载引导"，那句话不能删
  check('editor.html 声明是下载引导', ed.includes('浏览器无法运行编辑器本体'));
  check('文档保留了桌面应用这条路', doc.includes('桌面应用'));

  // 草稿页工具栏不再有独立的「打开编辑器」卡片；草稿页也没有面板，
  // 桌面应用走 /editor.html 或直接开程序 —— 这条是有意为之，钉住它。
  const pa = read('js/page-actions.js');
  check(
    '工具栏没有「打开编辑器」卡片',
    !/page-action-card">打开编辑器</.test(pa),
  );
  check(
    '草稿页的 paEdit 仍隐藏（桌面入口不在草稿页）',
    /id="paEdit"\$\{draftHide\}/.test(pa),
  );

  // 浏览器内编辑器：草稿页工具栏那张卡片就叫「编辑」
  check('工具栏有「编辑」卡片', /id="paEditSource">编辑</.test(pa));
  check('「编辑」卡片只给草稿显示', /\$\{canEditBody \?/.test(pa));
  check(
    '板式展示页也出「编辑」卡片（改的是 CSS，不是正文）',
    // 板式展示页曾经被整块排除，作者没有任何入口可改自己的样式。
    // 现在正文仍不可改，但样式要能改 —— 所以 canEditBody 不再排除它。
    /canEditBody\s*=\s*isDraft/.test(pa) && !/isDraft\s*&&\s*!isThemePage/.test(pa),
  );
  check(
    '已上线板式页有单独的编辑入口文案',
    /isPublishedThemePage/.test(pa) && pa.includes('编辑板式样式'),
  );

  const edMod = read('js/page-actions/editor.js');
  // 骨架锁行/前端拼回那一版早已换成「只提交区段、服务端就地替换」。
  // 下面两条原先钉的是 splitSkeleton/joinSkeleton，函数删掉后它们只会
  // 一直红着，改为钉现在的约定。
  check(
    '编辑器只改标记之间的区段',
    edMod.includes('EDIT_START') && edMod.includes('STYLE_START') && edMod.includes('marker'),
  );
  check(
    '前端不再拼回整篇（区段交给服务端拼）',
    !edMod.includes('splitSkeleton') && !/payload\.content\s*=/.test(edMod),
  );
  check('编辑器支持 Ctrl+S', edMod.includes("'Ctrl-S'"));
  check('保存走 /api/draft/content', edMod.includes('/api/draft/content'));
  check('409 冲突有单独提示', edMod.includes('409'));
  check(
    '文档写明浏览器内可改正文',
    doc.includes('浏览器内') && /工具栏「编辑」/.test(doc),
  );
  // 双轨表述：既要说浏览器内能改，也要保留桌面应用的完整编辑定位
  check(
    '文档把两条路并列写清楚',
    /浏览器内小改.*桌面应用完整编辑/.test(doc) ||
      (doc.includes('浏览器内「编辑」') && doc.includes('桌面应用')),
  );
  // 这条最容易写反：浏览器内编辑器只改正文区段，不是整页
  check(
    '文档正确说明只改正文区段',
    doc.includes('只改正文区段') || doc.includes('只改正文'),
  );
  check(
    '文档没说成整页都能改',
    !/浏览器内[^。\n]{0,20}可改整页/.test(doc),
  );
}

// ---- 3. 板式同样在浏览器里改，改的是 CSS ----
{
  // 板式曾经有一份独立的编辑器（js/theme-editor.js）挂在 xxx.css.html
  // 预览页上。现在两边共用 page-actions 的编辑面板：板式只出「样式」
  // 一个区段，写的是 drafts/<id>.css。
  const edMod = read('js/page-actions/editor.js');
  check('板式走同一套编辑面板', /THEME_RE/.test(edMod));
  check('板式只有「样式」区段', /current\s*=\s*isTheme\s*\?\s*'style'/.test(edMod));
  check('板式保存走主题接口', edMod.includes('/api/meta/theme-edit'));
  check('板式提交的是整份 CSS', /payload\s*=\s*\{\s*path:\s*draftPath,\s*content/.test(edMod));
  check('板式编辑器同样支持 Ctrl+S', edMod.includes("'Ctrl-S'"));
  check('独立的板式编辑器已删除', !fs.existsSync(path.join(SITE, 'js/theme-editor.js')));
  check('文档写了 Ctrl+S 保存', doc.includes('Ctrl+S'));
}

// ---- 4. 数值上限 ----
{
  const content = read('functions/api/draft/content.js');
  check('正文上限 500 KB', content.includes('const MAX_CONTENT = 500 * 1024'));
  check('文档写了 500 KB', doc.includes('500 KB'));
  check('保存限流 60 次/分钟', /draft-save:.*60 \* 1000, 60/.test(content));
  check('文档写了 60 次/分钟', doc.includes('60 次/分钟'));

  const lf = read('sandbox/local--files.html');
  check('图片上限 5 MB', lf.includes('5 * 1024 * 1024'));
  check('文档写了 5 MB', doc.includes('5 MB'));
}

// ---- 5. 文件名规则 ----
{
  const idx = read('functions/api/draft/index.js');
  check(
    '文件名不能含点',
    idx.includes('文件名不能包含点和后缀') || idx.includes('不能包含点'),
  );
  check('文档写了不能填后缀', doc.includes('不要填后缀'));
  check('文档给了反例表格', doc.includes('regions.html'));
}

// ---- 6. 草稿是公开的 ----
{
  const mw = read('functions/_middleware.js');
  check('中间件声明草稿目录公开', mw.includes('草稿目录保持公开'));
  check('文档写明草稿公开', doc.includes('草稿是公开的'));
  check('文档给了隐私提醒', doc.includes('隐私'));
}

// ---- 7. 提交审核后保存会撤回 ----
{
  const content = read('functions/api/draft/content.js');
  check('保存会撤回审核', content.includes('withdrawnReview'));
  check('文档警告了这件事', doc.includes('撤回'));

  const fn = read('docs/sandbox-functions.md');
  check('功能文档同样记录撤回规则', fn.includes('保存即撤回审核'));
}

// ---- 8. 上线是搬家 ----
{
  check('文档写明上线会删草稿', doc.includes('删除') && doc.includes('草稿列表里彻底消失'));
  check('文档写明不可逆', doc.includes('不可逆'));

  const sandboxJs = read('js/sandbox.js');
  check(
    '前端确认框也这么说',
    sandboxJs.includes('上线后草稿文件将移动到站点根目录'),
  );
}

// ---- 9. 图片审核链路 ----
{
  const lf = read('functions/api/page/local--files.js');
  check('图片走 AI 审核', lf.includes('llava'));
  check('SVG 转人工', lf.includes('SVG 需人工审核'));
  check('文档写了 AI 审核', doc.includes('AI 视觉审核'));
  check('文档写了 SVG 转人工', doc.includes('SVG'));
}

// ---- 10. 板式总览解析：只认下划线 ----
{
  const themes = read('functions/api/meta/themes.js');
  // 真正把修复钉住：正则里不许再出现 [-_] 兼容写法，
  // 否则"某天有人为了兼容又把连字符加回来"会被静默放过。
  // 只看代码行，注释里提到历史写法（`/^theme[-_]/`）不算违规
  const themesCode = themes
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n');
  check(
    'themes.js 只认下划线前缀（无 [-_] 兼容）',
    /theme_\(\[a-z0-9-\]\+\)/.test(themesCode) && !/theme\[-_\]/.test(themesCode),
  );
  // 文档要说明这个问题已经修复，而不是继续挂着"已知断裂"
  check('文档说明板式总览已修复', /已修复|现已统一为下划线/.test(doc));
}

// ---- 11. 待审恒为 0 这个坑 ----
{
  const fn = read('docs/sandbox-functions.md');
  check('功能文档记录待审恒为 0', fn.includes('「待审」恒为 0') || fn.includes('恒为 0'));
  check('文档提醒别信待审 0', doc.includes('待审'));
}

// ---- 11b. 改已上线页面走副本，不是直接改 ----
{
  const pa = read('js/page-actions.js');
  check('存在「在沙盒站内编辑」入口', pa.includes('在沙盒站内编辑'));
  check('它调用 edit-copy 建副本', pa.includes('/api/page/edit-copy'));
  check(
    '副本创建后给出明确提示',
    pa.includes('副本已创建'),
  );
  check('文档写了副本机制', doc.includes('副本'));
  check('文档指向 edit-copy', doc.includes('/api/page/edit-copy'));
  check('文档说明下载草稿列表里找不到旧稿', doc.includes('它已经不在了'));

  // edit-copy 接口确实存在
  check(
    'edit-copy 端点存在',
    fs.existsSync(path.join(SITE, 'functions/api/page/edit-copy.js')),
  );
}

// ---- 12. 文档交叉引用真实存在 ----
{
  for (const f of ['sandbox-functions.md', 'sandbox-ui.md', 'backend-api.md']) {
    check('引用的 ' + f + ' 存在', fs.existsSync(path.join(SITE, 'docs', f)));
  }
  check('引用了教程页', doc.includes('/sandbox/tutorial.html'));
  check('教程页存在', fs.existsSync(path.join(SITE, 'sandbox/tutorial.html')));
}

// ---- 13. 文内章节编号引用不能悬空 ----
{
  // 收集文档里所有 "见 5.4" / "见 2.4" 这类引用，确认目标小节标题真的存在
  const refs = [...doc.matchAll(/见\s*(\d+\.\d+)/g)].map((m) => m[1]);
  for (const r of new Set(refs)) {
    check('引用的 ' + r + ' 节存在', new RegExp('^## ' + r.replace('.', '\\.') + ' ', 'm').test(doc));
  }
}

// ---- 14. 正文子节标签的真实约定 ----
{
  // 正式页面（非教程页）里 sub-head 用的是 <div>，文档必须按这个教
  const rules = read('rules.html');
  check('正式页面 sub-head 用 div', /<div class="sub-head"/.test(rules));
  check('文档教创作者用 div', doc.includes('<div class="sub-head">'));
}

if (bad) {
  console.error('\n' + bad + ' 处与源码不符');
  process.exitCode = 1;
} else {
  console.log('\n全部核实通过');
}
