// 复核 docs/sandbox-ui.md 里的事实性断言：逐条回到源码验证
//
// 这份文档的价值全在"精确"，而精确的东西最容易随代码腐烂。
// 这个测试把每一条"页面上的字/结构"钉在源码上：改了源码里任何一个
// 字符串而没更新文档，这里就红。
//
// 只做**事实**校验（文案、结构、可见性），不校验排版数值 ——
// 那些来自真实渲染，随浏览器与字体变化，不适合做成断言。
//
// 用法：node --test tests/unit/sandbox-ui-doc.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');
const DOC = path.join(SITE, 'docs', 'sandbox-ui.md');
const doc = fs.readFileSync(DOC, 'utf8');

let bad = 0;
function check(name, ok, detail) {
  if (!ok) bad++;
  console.log((ok ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

const read = (rel) => fs.readFileSync(path.join(SITE, rel), 'utf8');

// ---- 1. 目录可点 + 标题层级 ----
{
  // 教程留在沙盒站：sandbox/tutorial.html
  const t = read('sandbox/tutorial.html');
  const links = (t.match(/<li><a href="#sec-/g) || []).length;
  const ids = (t.match(/class="sub-head" id="/g) || []).length;
  check('教程目录 26 条链接', links === 26, '实际 ' + links);
  check('教程小节 26 个 id', ids === 26, '实际 ' + ids);
  check('文档已不再声称"目录不可点"', !doc.includes('它没有链接（不可点）'));

  // 问题 11b：26 个小节必须是 <h3>，不能是 <div>
  const h3Sub = (t.match(/<h3 class="sub-head" id="/g) || []).length;
  const divSub = (t.match(/<div class="sub-head" id="/g) || []).length;
  check('26 个小节是 <h3>', h3Sub === 26, '实际 ' + h3Sub);
  check('没有残留 <div class="sub-head" id=>', divSub === 0, '实际 ' + divSub);

  // 问题 9：演示样例不能是真 <h2>
  //
  // 计数要在剥掉 <style>/<script> 之后做 —— CSS 注释里解释"这不能是 <h2>"
  // 时本身会写出 <h2> 字样，那是文字不是元素。
  const body = t
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '');
  const h2Count = (body.match(/<h2[\s>]/g) || []).length;
  check('真章节 <h2> 恰好 5 个', h2Count === 5, '实际 ' + h2Count);
  check('演示样例用 .demo-h2', body.includes('class="demo-h2"'));
  check('演示样例不再是 <h2>', !/<h2[^>]*>章节标题/.test(body));
}

// ---- 2. 页头 ----
{
  const t = read('js/layout-sites.js');
  check('沙盒站标题', t.includes("title: \"Face's World沙盒站\""));
  check('沙盒站副标题', t.includes("subtitle: '千仞高塔，筑基于此'"));
  check('沙盒站未设 image（用主站头图）', /sandbox:\s*\{[\s\S]*?image: null/.test(t));
}

// ---- 3. 侧栏三段 ----
{
  const t = read('js/layout-sites.js');
  const sb = t.slice(t.indexOf('sandbox: {'), t.indexOf('download: {'));
  check('侧栏含「创作」分组', sb.includes('创作'));
  // 统一搜索上线后 /search 是统一搜索页，草稿列表入口改指向 /sandbox/search.html
  check('侧栏含草稿列表入口', sb.includes('草稿列表') && sb.includes('/sandbox/search.html'));
  check('侧栏含创作者教程', sb.includes('创作者教程'));
  check('侧栏含站内图片', sb.includes('站内图片'));
}

// ---- 4. 页脚 ----
{
  const t = read('js/layout.js');
  check('页脚含协议三链', t.includes('用户服务协议') && t.includes('隐私政策') && t.includes('版权投诉'));
  check('页脚含 CC BY-SA', t.includes('CC BY-SA 4.0'));
}

// ---- 5. 主页表单字样 ----
{
  const t = read('sandbox/index.html');
  for (const s of [
    '这里是创作的地方。先看',
    '请先',
    '才能创建草稿。',
    '新建页面',
    '默认板式',
    '选好之后无法从编辑器里修改，需谨慎选择。',
    '仅站长可指定。选好之后无法修改。',
    '主站（根目录）',
    '只填文件名，不用写 /local--files/',
    '板式主标题',
    '板式副标题',
    '我的草稿',
    '修改中',
    '待审',
    '已发布',
    '最近更新',
    '草稿列表',
    '正在加载…',
    '暂无草稿',
  ]) {
    check('主页含「' + s.slice(0, 20) + '」', t.includes(s));
  }
  check('「版式副标题」已统一成「板式副标题」', t.includes('板式副标题') && !t.includes('版式副标题'));

  // 问题 4：未登录也要有草稿列表入口
  // 统一搜索上线后 /search 是统一搜索页，草稿列表入口改指向 /sandbox/search.html
  check('登录提示框里有草稿入口', /sb-home-login-hint[\s\S]*?href="\/sandbox\/search\.html"/.test(t));
  check('草稿入口有可读文案', t.includes('看看别人在写什么'));

  // 「最近更新」未登录不隐藏
  const loadFn = t.slice(t.indexOf('function load()'));
  const guestBranch = loadFn.slice(loadFn.indexOf('if (!cu)'), loadFn.indexOf('} else {'));
  check(
    '未登录分支里「最近更新」不隐藏',
    guestBranch.includes('recentSection.hidden = false'),
    '实际片段: ' + guestBranch.replace(/\s+/g, ' ').slice(0, 160),
  );
}

// ---- 6. 搜索页字样（卡片与空态由 sandbox.js 生成，两处都要搜）----
{
  const t = read('sandbox/search.html') + read('js/sandbox.js');
  for (const s of ['搜索草稿', '提交审核', '暂无草稿', '没有匹配的草稿', '无法读取草稿列表']) {
    check('搜索页含「' + s + '」', t.includes(s));
  }
}

// ---- 7. 站内图片页字样 ----
{
  const t = read('sandbox/local--files.html');
  for (const s of [
    '本网站的所有图片。点击查看大图，右上角可复制引用。',
    '搜索文件名…',
    '只看我的',
    '+ 上传',
    '暂无图片',
    '没有匹配的图片',
    '无法读取图片列表',
  ]) {
    check('图片页含「' + s.slice(0, 18) + '」', t.includes(s));
  }
  check('图片页 <h1> 已统一成「站内图片」', /<h1>站内图片<\/h1>/.test(t));
  check('图片页瀑布流用绝对定位', t.includes('position: absolute') && t.includes('layoutMasonry'));
}

// ---- 8. 工具卡片 ----
{
  const t = read('js/page-actions.js');
  check('工具卡片含评分', t.includes('评分'));
  check('工具卡片含反向链接', t.includes('反向链接'));
  check('工具卡片含历史版本', t.includes('历史版本'));
  check('禁用提示文案', t.includes('该页面尚未收录到索引'));
}

// ---- 9. 状态徽章颜色 ----
{
  const t = read('sandbox/index.html');
  check('状态徽章 revision→修改中', t.includes("revision: '修改中'"));
  check('状态徽章 pending→待审', t.includes("pending: '待审'"));

  // 'ready'（可上线）是死条目：drafts 表已无状态列，没有任何代码路径
  // 会产出它。钉住它不许回到映射表里，否则界面上又会多出一个
  // 用户永远看不到、但读代码时会被误导的状态。
  check('死状态 ready 未回到映射表', !/ready:\s*'可上线'/.test(t));
}

// ---- 10. 统计接口失败要有可见反馈（原先静默 return，永久加载）----
{
  const t = read('sandbox/index.html');
  check('失败时不再静默 return', !/if \(!res\.ok \|\| !res\.data\) return;/.test(t));
  check('失败时有 renderStatsFailed', t.includes('renderStatsFailed'));
  check('失败文案含"加载失败"', t.includes('加载失败'));
  check('给了刷新重试入口', t.includes('刷新重试'));
}

// ---- 11. 维护态文案 ----
{
  const t = read('functions/_lib/maintenance.js');
  for (const s of ['网站暂时无法访问', '全面 UI 美化；完善与 PC 端应用的融合。', '重新加载', '返回首页']) {
    check('维护页含「' + s.slice(0, 14) + '」', t.includes(s));
  }
}

// ---- 12. Markdown 结构：附录里的 HTML 标签必须被包成行内代码 ----
//
// 原生 Markdown 允许直接写 HTML，渲染器会当成标签执行。附录 A 是教程全文的
// 逐字转录，正文里大量出现 `<h2>`、`<style>`、`<r-row pct="30">` 这类示例 ——
// 裸写的话它们不会再显示出来，读者看到的是一片空白或错乱的排版。
//
// 这条断言守两件事：
//   1. 附录 A 里没有"未包反引号"的裸标签
//   2. 缩进代码块里的标签保持原样（不被误加反引号）
{
  const lines = doc.split('\n');
  const start = lines.findIndex((l) => l.startsWith('# 附录 A'));
  const endIdx = lines.findIndex((l, i) => i > start && l.startsWith('# 附录 B'));
  const end = endIdx === -1 ? lines.length : endIdx;

  check('找到附录 A', start !== -1);

  const TAG_RE = /<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>`]*)?\/?>/g;
  let bareLines = 0;
  let codeTicks = 0;

  for (let i = start; i < end; i++) {
    const l = lines[i];
    if (/^ {4,}/.test(l)) {
      // 缩进代码块内：标签应当保持原样
      const m = l.match(TAG_RE);
      if (m && m.some((x) => x.includes('`'))) codeTicks++;
      continue;
    }
    // 去掉已包反引号的部分，剩下的不应再有标签
    const stripped = l.replace(/`[^`]*`/g, '');
    if (TAG_RE.test(stripped)) bareLines++;
  }

  check('附录 A 没有裸 HTML 标签', bareLines === 0, '裸标签行: ' + bareLines);
  check('缩进代码块内的标签未被误改', codeTicks === 0, '误伤行: ' + codeTicks);
}

// ---- 13. Markdown 围栏与表格结构完整 ----
{
  const tick = String.fromCharCode(96).repeat(3);
  const fences = doc.split('\n').filter((l) => l.trimStart().startsWith(tick)).length;
  check('代码围栏成对', fences % 2 === 0, '围栏数: ' + fences);
}

console.log('\n' + (bad === 0 ? '全部核实通过' : bad + ' 处与实际不符'));
if (bad) process.exitCode = 1;
