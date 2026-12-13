// 草稿端点 /api/draft/content 的区段写入契约
//
// 浏览器内编辑器只发区段（style / editable），骨架留在服务端拼。
// 这里是"客户端改不坏骨架"的正面验证：直接跑真实端点代码，
// 不是读源码做字符串匹配（那部分在 sandbox-functions-doc.mjs）。
//
// 用法：node --test tests/unit/draft-content-sections.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');
const SRC = fs.readFileSync(path.join(SITE, 'functions/api/draft/content.js'), 'utf8');

// ---- 把 content.js 里的纯函数抠出来单独跑 ----
//
// 端点的 handler 依赖 D1/KV，没法整体调用；但拼接与护栏都是纯函数。
// 用 Function 从源码里取这几个函数，保证测的就是线上那份实现
// （而不是测试里另抄一份——那样两边漂移了测试也不会红）。
function loadFns() {
  const names = [
    'extractSection',
    'mergeSection',
    'wrapStyleSection',
    'unwrapStyleSection',
    'hasStructureEscape',
  ];
  const consts = [
    'STYLE_RE',
    'EDIT_RE',
    'SCRIPT_RE',
    'STRUCTURE_ESCAPE_RE',
    'STYLE_OPEN_RE',
    'STYLE_CLOSE_RE',
    'COMMENT_RE',
  ];

  const parts = [];
  for (const c of consts) {
    const m = SRC.match(new RegExp('^const ' + c + " = .*?;$", 'm'));
    assert.ok(m, '源码里找不到常量 ' + c);
    parts.push(m[0]);
  }
  for (const n of names) {
    const start = SRC.indexOf('function ' + n + '(');
    assert.ok(start >= 0, '源码里找不到函数 ' + n);
    // 从函数头开始按大括号配平，取到完整的函数体
    const i = SRC.indexOf('{', start);
    let depth = 0;
    let end = -1;
    for (let p = i; p < SRC.length; p++) {
      if (SRC[p] === '{') depth++;
      else if (SRC[p] === '}') {
        depth--;
        if (depth === 0) {
          end = p + 1;
          break;
        }
      }
    }
    assert.ok(end > 0, '函数 ' + n + ' 的大括号不配平');
    parts.push(SRC.slice(start, end));
  }

  const fn = new Function(parts.join('\n') + '\nreturn {' + names.concat(consts).join(',') + '};');
  return fn();
}

const F = loadFns();

// 与真实草稿保持一致的骨架（STYLE 在 head 里，EDIT 在正文里）
function makeDraft(styleInner = '', editInner = '') {
  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN">',
    '<head>',
    '  <meta charset="utf-8">',
    '  <title>测试页</title>',
    '  <!-- STYLE_START -->',
    styleInner,
    '  <!-- STYLE_END -->',
    '</head>',
    '<body>',
    '  <header class="site-header"></header>',
    '  <main class="page-container">',
    '    <div class="region-content">',
    '      <h1>标题</h1>',
    '      <!-- EDIT_START -->',
    editInner,
    '      <!-- EDIT_END -->',
    '    </div>',
    '  </main>',
    '  <footer class="site-footer"></footer>',
    '</body>',
    '</html>',
  ].join('\n');
}

// ---- 拼接 ----

test('只写正文：样式区段一个字节都不动', () => {
  const src = makeDraft('\n<style>\n.a{color:red}\n</style>\n', '\n原正文\n');
  const out = F.mergeSection(src, F.EDIT_RE, '新正文');
  assert.ok(out.includes('新正文'));
  assert.ok(!out.includes('原正文'));
  assert.ok(out.includes('.a{color:red}'), '样式被波及了');
});

test('只写样式：正文一个字节都不动', () => {
  const src = makeDraft('\n', '\n原正文\n');
  const out = F.mergeSection(src, F.STYLE_RE, '<style>\n.b{}\n</style>');
  assert.ok(out.includes('原正文'), '正文被波及了');
  assert.ok(out.includes('.b{}'));
});

test('骨架的页头页脚主容器都还在', () => {
  const src = makeDraft();
  let out = F.mergeSection(src, F.EDIT_RE, 'x');
  out = F.mergeSection(out, F.STYLE_RE, '<style>\n.a{}\n</style>');
  for (const s of ['<!DOCTYPE html>', '<header class="site-header">', '<footer class="site-footer">', '</html>']) {
    assert.ok(out.includes(s), '少了 ' + s);
  }
});

test('合并是幂等的：同样的内容写两次结果相同', () => {
  const src = makeDraft();
  const once = F.mergeSection(src, F.EDIT_RE, '同样正文');
  const twice = F.mergeSection(once, F.EDIT_RE, '同样正文');
  assert.equal(once, twice);
});

test('清空区段只清内容，标记本身留着', () => {
  const src = makeDraft('', '要被清掉的正文');
  const out = F.mergeSection(src, F.EDIT_RE, '');
  assert.ok(!out.includes('要被清掉的正文'));
  assert.ok(out.includes('<!-- EDIT_START -->'));
  assert.ok(out.includes('<!-- EDIT_END -->'));
});

test('缺标记时 extractSection 返回 null（端点据此报 400）', () => {
  assert.equal(F.extractSection('<html></html>', F.EDIT_RE), null);
  assert.equal(F.extractSection('<html></html>', F.STYLE_RE), null);
});

// ---- 样式包装 ----
//
// STYLE 区段落在 <head> 里，浏览器只认 <style> 元素内的 CSS。
// 裸写规则在 head 里是纯文本，等于没写 —— 这就是这层包装存在的原因。

test('样式内容被包进 style 标签', () => {
  assert.equal(F.wrapStyleSection('.a{color:red}'), '<style>\n.a{color:red}\n</style>');
});

test('已经包好的再包一次不会套娃', () => {
  const once = F.wrapStyleSection('.a{}');
  const twice = F.wrapStyleSection(once);
  assert.equal(once, twice);
  assert.equal((twice.match(/<style>/g) || []).length, 1);
});

test('带属性的 style 标签也能识别', () => {
  assert.equal(F.wrapStyleSection('<style media="screen">.a{}</style>'), '<style>\n.a{}\n</style>');
});

test('空样式不生成空 style 标签', () => {
  assert.equal(F.wrapStyleSection(''), '');
  assert.equal(F.wrapStyleSection('   \n  '), '');
  assert.equal(F.wrapStyleSection(null), '');
});

test('读写往返：写进去的和读回来的一致', () => {
  const css = '.a{color:red}\n.b{margin:0}';
  assert.equal(F.unwrapStyleSection(F.wrapStyleSection(css)), css);
});

test('只有注释的样式保留注释', () => {
  assert.equal(F.wrapStyleSection('/* 说明 */'), '<style>\n/* 说明 */\n</style>');
});

// ---- 结构逃逸护栏 ----
//
// 区段内容里出现这些标签，会提前闭合页面骨架：</head> 能让 style 之后的
// 内容漏到 body 外，</body></html> 能提前结束文档。护栏在后端，因为
// 接口公开可调，前端拦不住直接 POST。

test('护栏放行正常内容', () => {
  for (const ok of [
    '<p>正文</p>',
    '<h1>标题</h1>',
    '<header>页内小节</header>',
    '.a{color:red}',
    '/* <body> 只是注释里提到 */',
    '<style>.a{}</style>',
    '<a href="/x">链接</a>',
  ]) {
    assert.equal(F.hasStructureEscape(ok), false, '误判为逃逸: ' + ok);
  }
});

test('护栏拦住能闭合骨架的标签', () => {
  for (const bad of ['</head>', '</body>', '</html>', '<body>', '<html lang="en">', '<!DOCTYPE html>', '<p>正文<html></p>']) {
    assert.equal(F.hasStructureEscape(bad), true, '漏放了: ' + bad);
  }
});

test('大小写与空白变体也拦得住', () => {
  for (const bad of ['</HEAD>', '</ Head >', '<!doctype html>', '</Body >']) {
    assert.equal(F.hasStructureEscape(bad), true, '漏放了: ' + bad);
  }
});

test('剥注释不会给逃逸开后门', () => {
  // 剥注释是为了放过"注释里提到 body"，但攻击者若能把标签挤在注释边界上，
  // 剥完就被放行了。这些写法注释待不住，必须照拦。
  for (const bad of [
    '</head>/* 假装注释 */',
    '*/ </head> /*',
    '/**/</body>',
    '<!-- --><html>',
    '</head><!--',
    '/* 注释 */</head>',
    '</style></head><body>',
  ]) {
    assert.equal(F.hasStructureEscape(bad), true, '剥注释后漏放了: ' + bad);
  }
});

test('注释里提到结构标签不报错', () => {
  // 这些是正常写法，作者不该被拦
  for (const ok of [
    '/* 调整 body 间距 */ .a{margin:0}',
    '<!-- 页头由 body 生成 -->',
    '/* 这个页面的 head 里有统计脚本 */',
  ]) {
    assert.equal(F.hasStructureEscape(ok), false, '误拦了: ' + ok);
  }
});

test('恶意内容落在标记之间，撕不开骨架', () => {
  // 先让护栏放行不了的被拒；这里验证即使内容很怪，拼接后骨架仍完整
  const src = makeDraft();
  const evil = '<div onclick="alert(1)">普通内容</div>';
  const out = F.mergeSection(src, F.EDIT_RE, evil);
  const i = out.indexOf('<!-- EDIT_START -->');
  const j = out.indexOf('<!-- EDIT_END -->');
  assert.ok(out.indexOf(evil) > i && out.indexOf(evil) < j, '内容没落在标记之间');
  assert.ok(out.trimEnd().endsWith('</html>'));
});

console.log('');
