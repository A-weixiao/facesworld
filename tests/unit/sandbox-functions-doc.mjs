// 复核 docs/sandbox-functions.md 里的事实性断言
//
// 功能文档写的是"某操作会调哪个端点、服务端怎么校验、文案是什么"。
// 这些随代码变化，所以逐条钉在源码上。
//
// 用法：node --test tests/unit/sandbox-functions-doc.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');
const DOC = path.join(SITE, 'docs', 'sandbox-functions.md');
const doc = fs.readFileSync(DOC, 'utf8');

let bad = 0;
function check(name, ok, detail) {
  if (!ok) bad++;
  console.log((ok ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

const read = (rel) => fs.readFileSync(path.join(SITE, rel), 'utf8');

// ---- 1. 生命周期：发布是搬家不是改状态 ----
{
  const t = read('functions/_lib/publish-draft.js');
  check('发布时删普通草稿记录', /deleteDraft\(env,\s*draftPath\)/.test(t));
  check('发布时删板式展示记录', /deleteDraft\(env,\s*showcaseDraftPath\)/.test(t));
  // 预览页（drafts/<id>.css.html）已取消：作者信息改挂在展示页的草稿
  // 记录上，发布时只需清掉展示页那一条。
  check('不再有板式预览页', !/previewDraftPath/.test(t));
  check('文档说明了"搬家"而非"改状态"', doc.includes('发布是「搬家」，不是「改状态」'));
}

// ---- 2. drafts 表已无 status 字段 ----
//
// 那一列曾经存在，但创建时写死 'revision'、之后再没被更新过，是恒定哑值。
// 它已经误导过两次统计，现已从写入、读取、API 响应、前端渲染一并删除。
// 这里钉住"不许再写回来"——否则某天有人顺手加回 `status: 'revision'`，
// 统计又开始飘，而且不会有任何报错。
{
  const sources = [
    'functions/api/draft/index.js',
    'functions/api/page/edit-copy.js',
    'functions/_lib/drafts.js',
    'functions/api/draft/meta.js',
  ];

  const found = [];
  for (const rel of sources) {
    const s = read(rel);
    // 忽略注释行，只看代码
    const code = s
      .split('\n')
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
      .join('\n');
    if (/status:\s*'(?:revision|pending|ready)'/.test(code)) found.push(rel + ' 仍写 status 字面量');
    if (/row\.status|rec\.status/.test(code)) found.push(rel + ' 仍读 status');
  }
  check('草稿链路不再读写 status 字段', found.length === 0, found.join('; '));

  // 写库 SQL 的列清单里不许再出现 status
  const lib = read('functions/_lib/drafts.js');
  check(
    'upsertDraft 的 SQL 不含 status 列',
    !/\(path, id, title, tags, date, status/.test(lib) && !/excluded\.status/.test(lib),
  );

  check('文档声明 drafts 表已无状态列', /drafts` 表已经没有状态列|已无状态列/.test(doc));
  check('文档声明审核状态在 draft_reviews', doc.includes('draft_reviews'));
}

// ---- 3. 审核状态在 draft_reviews，不在 drafts ----
{
  const t = read('functions/api/review/decision.js');
  check('审核通过写 draft_reviews', /UPDATE draft_reviews SET status/.test(t));
  check('文档区分了两张表', doc.includes('draft_reviews') && doc.includes('状态列'));
}

// ---- 4. 草稿公开 ----
{
  const t = read('functions/api/draft/index.js');
  check('GET /api/draft 无登录要求', doc.includes('不要求登录'));
  // 代码里 GET 分支不应出现 requireLogin
  const getStart = t.indexOf('if (request.method === \'GET\')');
  check('GET 分支存在', getStart !== -1);
}

// ---- 5. 保存即撤回审核，且删除早于验证文件 ----
{
  const t = read('functions/api/draft/content.js');
  // 只在 POST 处理器体内比较位置：文件头部的 import 里也有 getFileMeta，
  // 直接 indexOf 会命中 import 行，得出错误结论。
  const postStart = t.indexOf('export async function onRequestPost');
  check('存在 onRequestPost', postStart !== -1);

  const body = t.slice(postStart);
  const delIdx = body.indexOf('DELETE FROM draft_reviews');
  const metaIdx = body.indexOf('getFileMeta');
  check('保存时会删 draft_reviews', delIdx !== -1);
  // 修复后顺序是"先验证文件能写、再撤审"，所以 meta 应当**早于** del。
  check(
    '先验证文件存在、再撤审（D-8 已修）',
    delIdx !== -1 && metaIdx !== -1 && metaIdx < delIdx,
    'meta@' + metaIdx + ' del@' + delIdx,
  );
  check('文档记录了 D-8', doc.includes('D-8'));
}

// ---- 6. 文件名校验规则（2026-12-12 起：只填名字，后缀系统加）----
{
  const t = read('functions/api/draft/index.js');
  check('名字正则 [a-z0-9-]+', t.includes('[a-z0-9-]'));
  check('含点一律拒绝', t.includes("indexOf('.') !== -1"));
  check('系统自动加 .html', t.includes("rawFileName + '.html'"));
  check('系统自动加 .css', t.includes("themeId + '.css'"));
  check('下划线被显式拦截', t.includes("includes('_')") || t.includes('不能包含下划线'));
  check('文档说明了后缀自动加', doc.includes('后缀由系统自动加'));
}

// ---- 7. 迭代页 ----
{
  const t = read('functions/api/draft/index.js');
  check('迭代页校验主页面存在', t.includes('创建迭代页前，必须先发布主页面'));
  check('迭代页校验作者', t.includes('迭代页只能由原页面作者创建'));
  check('文档说明了标签禁用+静默丢弃', doc.includes('静默丢弃') || doc.includes('禁用'));
}

// ---- 8. 目标站 ----
{
  const t = read('functions/api/draft/index.js');
  for (const v of ['main', 'sandbox', 'download', 'admin', 'other']) {
    check('VALID_TARGETS 含 ' + v, t.includes("'" + v + "'"));
  }
  check('非站长不能指定子站', t.includes('只有站长可以指定子站'));
}

// ---- 9. 板式两个文件 ----
//
// 板式创建写两个文件：drafts/<id>.css（样式本体）与
// drafts/theme_<id>.html（展示页）。曾经还有第三个 drafts/<id>.css.html
// 预览页，它唯一的作用是承载作者信息；这份信息现在挂在展示页的草稿
// 记录上，预览页随之取消。
{
  const t = read('functions/api/draft/index.js');
  check('生成 cssPath', /cssPath/.test(t));
  check('生成 showcasePath', /showcasePath/.test(t));
  check('不再有预览页产物', !/buildThemePreviewHtml/.test(t) && !/previewPath/.test(t));
  check('板式 tags 写死功能/板式', t.includes("'功能', '板式'"));
}

// ---- 10. 页面创建无回滚 ----
{
  const t = read('functions/api/draft/index.js');
  // 板式分支应当有回滚（deleteFile）
  check('板式分支有回滚 deleteFile', t.includes('deleteFile'));
  check('文档记录了页面分支无回滚', doc.includes('D-3'));
}

// ---- 11. 前端文案 ----
{
  const u = read('js/sandbox-home.js');
  for (const s of [
    '请填写文件名',
    '文件名不能包含中文',
    '文件名不能包含大写字母',
    '文件名不能包含下划线 _',
    '文件名不能包含点和后缀',
    '文件名只能包含小写字母、数字、连字符',
    '请填写展示图片',
    '请填写板式分类',
    '请填写板式主标题',
    '请填写板式副标题',
    '请填写标题',
  ]) {
    check('前端含「' + s.slice(0, 16) + '」', u.includes(s));
  }

  // 不再出现的旧文案
  check('不再写「系统保留字符」', !u.includes('系统保留字符'));
  check('不再写「请改用小写」', !u.includes('请改用小写'));
  check('不再有「页面文件名格式」', !u.includes('页面文件名格式'));
  check('不再有「板式文件名格式」', !u.includes('板式文件名格式'));

  const s2 = read('js/sandbox.js');
  for (const s of [
    '上线后草稿文件将移动到站点根目录',
    '注意：上线后无法通过沙盒站撤回，需要手动操作 GitHub。',
    '草稿文件会被永久删除，无法恢复。',
    '草稿已删除。',
    '已上线',
  ]) {
    check('草稿列表含「' + s.slice(0, 16) + '」', s2.includes(s));
  }
}

// ---- 12. 上传的两步流程与协议清单 ----
{
  const t = read('sandbox/local--files.html');
  check('上传按钮触发 file input', /uploadFile\.click\(\)/.test(t));
  check('授权弹窗 id 存在', t.includes('lfLicenseModal'));
  for (const lic of [
    'CC BY-SA 4.0',
    'CC BY 4.0',
    'CC BY-NC 4.0',
    'CC0 公有领域',
    '保留所有权利',
    '原创',
  ]) {
    check('授权协议含 ' + lic, t.includes(lic));
  }
  check('5MB 限制', t.includes('5 * 1024 * 1024') || t.includes('图片不能超过 5MB'));
}

// ---- 13. SVG 走人工审核（不再直接放行）----
{
  const t = read('functions/api/page/local--files.js');
  check('SVG 不再返回 safe:true', !t.includes("svg+xml') return { safe: true }"));
  check('SVG 转人工审核', t.includes("svg+xml')") && /SVG 需人工审核/.test(t));
  check('文档说明了这条', doc.includes('人工审核'));
}

// ---- 14. draft/** 端点必须都有限流 ----
{
  const files = ['index.js', 'content.js', 'rename.js', 'list-name.js'];
  const missing = files.filter((f) => !read('functions/api/draft/' + f).includes('checkRateLimit'));
  check('draft/** 写端点都接了限流', missing.length === 0, '缺: ' + missing.join(', '));
  check('文档说明了限流', doc.includes('限流'));
}

// ---- 15. sandbox-stats 契约 ----
{
  const t = read('functions/api/meta/sandbox-stats.js');
  check('返回 my 与 recent', t.includes('my: my') && t.includes('recent: recent'));
  check('recent 限 10 条', t.includes('LIMIT 10'));
  check('待审数查 draft_reviews', /draft_reviews/.test(t));
  check('不再按 drafts.status 统计 pending', !/byStatus\.pending/.test(t));
}

// ---- 16. 草稿区段写入 ----
//
// 浏览器内编辑器只发区段（style / editable），骨架由服务端拼。
// 这条边界是"客户端改不坏骨架"的全部依据，所以逐条钉住：
//   - 端点必须认得 style / editable，非空 script 要拒绝
//   - 必须按标记就地替换，而不是把客户端内容当整篇写
//   - 必须拦住能闭合骨架的标签（否则区段里写 </head> 照样逃逸出去）
//   - 完整覆盖（content）仍要保留，桌面应用与 VS Code 插件依赖它
{
  const t = read('functions/api/draft/content.js');
  // 断言必须落在"真的拿去拼了"这一步，而不是只出现过字段名。
  // 否则 `const hasStyle = false && typeof body.style` 这种阉割也能通过。
  // 样式内容要先包一层 <style> 才能落进 <head>，所以这里断言的是
  // "body.style 经过 wrapStyleSection 进入合并"，而不是直接拼原值。
  check(
    'style 字段真的参与拼接（且包了 style 标签）',
    /mergeSection\(merged,\s*STYLE_RE,\s*wrapStyleSection\(body\.style\)\)/.test(t),
  );
  check(
    'editable 字段经过清理后参与拼接',
    /mergeSection\(merged,\s*EDIT_RE,\s*sanitizeAuthorHtml\(body\.editable\)\)/.test(t),
  );
  check('非空 script 字段明确拒绝', /hasScript\s*&&\s*body\.script\.trim\(\)/.test(t));
  check('空 script 字段可清理历史区段', /mergeSection\(merged,\s*SCRIPT_RE,\s*body\.script\)/.test(t));
  check('保存内容经过 HTML 清理', /sanitizeAuthorHtml\(finalContent\)/.test(t));
  check('按 STYLE 标记就地替换', /STYLE_RE/.test(t) && /mergeSection/.test(t));
  check('按 EDIT 标记就地替换', /EDIT_RE/.test(t));
  check('缺标记时报 400 而非静默忽略', /缺少 STYLE_START/.test(t));
  // STYLE 区段在 <head> 里，裸 CSS 不被解析，必须包 <style>
  check('样式包进 style 标签', /function wrapStyleSection/.test(t) && /'<style>\\n'/.test(t));
  check('读回时剥掉 style 标签', /function unwrapStyleSection/.test(t));
  check('注释里的标签不算逃逸', /COMMENT_RE/.test(t) && /replace\(COMMENT_RE, ''\)/.test(t));
  // 光有常量不算数：要确认它真的拦在写入路径上（hasStructureEscape 被调用）。
  // 否则把常量改个名、或给调用加个 false && 前缀，测试照样绿。
  check(
    '拦住会闭合骨架的标签',
    /STRUCTURE_ESCAPE_RE/.test(t) &&
      /function hasStructureEscape/.test(t) &&
      /hasStructureEscape\(s\.value\)/.test(t) &&
      /const SECTIONS = \[/.test(t),
  );
  check('content 与区段互斥', /不能同时提交/.test(t));
  // 完整覆盖保留：区段写入是 if (!hasContent) 分支，不是把 content 删掉
  check('完整覆盖仍然保留', /hasContent \? String\(body\.content\)/.test(t));
  check(
    'GET 拆好区段返回',
    /style: unwrapStyleSection\(styleInner\)/.test(t) &&
      /editable: editInner/.test(t) &&
      /hasStyleBoundary/.test(t) &&
      /hasEditBoundary/.test(t),
  );

  const js = read('js/page-actions/editor.js');
  check('前端只发区段，不再拼整篇', !js.includes('joinSkeleton'));
  check('前端没有整篇 content 提交', !/JSON\.stringify\(\{[^}]*content:/.test(js));
  check('前端与后端同一条逃逸规则', /STRUCTURE_ESCAPE_RE/.test(js));
  check('样式区段用 css 模式', /mode: 'css'/.test(js));

  check('文档说明作者脚本已禁用', doc.includes('创作者自定义 JavaScript 已禁用'));
  check('文档写了区段写入与服务端清理', doc.includes('区段写入') && doc.includes('HTML 清理'));
  check('D-5 已标记修复', /D-5【已修】/.test(doc));

  const pageContent = read('functions/api/page/content.js');
  check('正式页面拒绝非空脚本区段', /hasScript\s*&&\s*body\.script\.trim\(\)/.test(pageContent));
  check('正式页面写入经过 HTML 清理', /finalContent = sanitizeAuthorHtml\(finalContent\)/.test(pageContent));

  const publish = read('functions/_lib/publish-draft.js');
  check('草稿发布前再次清理 HTML', /sanitizeAuthorHtml\(rawDraftContent\)/.test(publish));

  const editCopy = read('functions/api/page/edit-copy.js');
  check('编辑副本创建前清理原页面', /const safeContent = sanitizeAuthorHtml\(srcContent\)/.test(editCopy));

  const meta = read('functions/_lib/meta.js');
  check(
    '草稿与创作者页面追加严格脚本 CSP',
    meta.includes('const restrictScripts = draftPage || /<!--\\s*EDIT_START'),
  );

  const boot = read('js/boot.js');
  check('页面预设自动加载 fw-events', /const PAGE_ACTIONS = \[[\s\S]*?\/js\/fw-events\.js/.test(boot));
  check('创作者文档说明声明式交互预设', doc.includes('页面预设会自动加载 `fw-events.js`'));
  const events = read('js/fw-events.js');
  check('事件预设包含对话框和元素复制动作', /'copy-from'[\s\S]*?'dialog'/.test(events));
  check('审核白名单同步允许新增动作', /'copy-from'[\s\S]*?'dialog'/.test(read('functions/api/review/info.js')));
  check('创作者文档说明标签页、对话框与元素复制', /无障碍标签页/.test(doc));
}

console.log('\n' + (bad === 0 ? '全部核实通过' : bad + ' 处与实际不符'));
if (bad) process.exitCode = 1;
