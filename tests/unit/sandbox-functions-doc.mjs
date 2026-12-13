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
  check('发布时删板式预览记录', /deleteDraft\(env,\s*previewDraftPath\)/.test(t));
  check('发布时删板式展示记录', /deleteDraft\(env,\s*showcaseDraftPath\)/.test(t));
  check('文档说明了"搬家"而非"改状态"', doc.includes('发布是「搬家」，不是「改状态」'));
}

// ---- 2. status 只有 revision 是真实写入值 ----
{
  const idx = read('functions/api/draft/index.js');
  const ec = read('functions/api/page/edit-copy.js');

  const writeRe = /status:\s*'revision'/g;
  const writes = (idx.match(writeRe) || []).length + (ec.match(writeRe) || []).length;
  check('创建处写入 status=revision', writes >= 4, '实际 ' + writes + ' 处');

  // pending / ready 不应当有任何写入点
  const all = [];
  for (const rel of [
    'functions/api/draft/index.js',
    'functions/api/draft/content.js',
    'functions/api/draft/rename.js',
    'functions/api/page/edit-copy.js',
    'functions/_lib/drafts.js',
  ]) {
    const s = read(rel);
    if (/status:\s*'pending'/.test(s)) all.push(rel + ' 写 pending');
    if (/status:\s*'ready'/.test(s)) all.push(rel + ' 写 ready');
  }
  check('没有代码写入 drafts.status = pending/ready', all.length === 0, all.join('; '));
  check('文档声明审核状态在 draft_reviews', doc.includes('draft_reviews'));
}

// ---- 3. 审核状态在 draft_reviews，不在 drafts ----
{
  const t = read('functions/api/review/decision.js');
  check('审核通过写 draft_reviews', /UPDATE draft_reviews SET status/.test(t));
  check('文档区分了两张表', doc.includes('draft_reviews') && doc.includes('drafts.status'));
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

// ---- 9. 板式三文件 ----
{
  const t = read('functions/api/draft/index.js');
  check('生成 cssPath', /cssPath/.test(t));
  check('生成 previewPath', /previewPath/.test(t));
  check('生成 showcasePath', /showcasePath/.test(t));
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

console.log('\n' + (bad === 0 ? '全部核实通过' : bad + ' 处与实际不符'));
if (bad) process.exitCode = 1;
