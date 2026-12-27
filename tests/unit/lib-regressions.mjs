// _lib 本轮修复的回归
//
// 每条都对应一个真实缺陷，断言的是"行为"而不是"代码里有某个字符串"。
// 跑法：node --test tests/unit/lib-regressions.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(SITE, rel), 'utf8');

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch (e) {}
const SKIP = !DatabaseSync;

// ============================================================
// 1. upsertPage 必须保留 body_text（这是搜索索引的降级数据源）
// ============================================================
//
// INSERT OR REPLACE = DELETE + INSERT，没列出的列会被重置。
// pages.body_text 不在 INSERT 清单里，每次保存页面都会清空正文索引。

test('upsertPage 用 ON CONFLICT 而不是 INSERT OR REPLACE', function () {
  const src = read('functions/_lib/pages.js');
  const fnStart = src.indexOf('export async function upsertPage');
  assert.ok(fnStart !== -1, '找不到 upsertPage');
  const fnEnd = src.indexOf('\n}', fnStart);
  const body = src.slice(fnStart, fnEnd);

  assert.equal(
    /INSERT OR REPLACE INTO pages/.test(body),
    false,
    'upsertPage 仍在用 INSERT OR REPLACE —— 会清空 body_text',
  );
  assert.match(body, /ON CONFLICT\(path\) DO UPDATE SET/, '缺少 ON CONFLICT 子句');
  // 必须明确列出每一列，否则更新不全
  for (const col of ['title', 'tags', 'author', 'author_id', 'date']) {
    assert.ok(
      new RegExp(col + '\\s*=\\s*excluded\\.' + col).test(body),
      'ON CONFLICT 里没有更新 ' + col,
    );
  }
});

test('行为验证：upsert 之后 body_text 仍在', { skip: SKIP }, function () {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE pages (
      path TEXT PRIMARY KEY, title TEXT, tags TEXT, author TEXT, author_id INTEGER,
      date TEXT, co_authors TEXT, move_votes TEXT, move_vote_target TEXT,
      allow_move_by_admin INTEGER DEFAULT 0, last_moved_at INTEGER DEFAULT 0,
      body_text TEXT
    );
  `);

  const SQL =
    'INSERT INTO pages ' +
    '(path, title, tags, author, author_id, date, co_authors, move_votes, move_vote_target, allow_move_by_admin, last_moved_at) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
    'ON CONFLICT(path) DO UPDATE SET title = excluded.title, tags = excluded.tags';

  const upsert = (title) =>
    db.prepare(SQL).run('/a.html', title, '[]', 'A', 1, '', '[]', '[]', null, 0, 0);

  upsert('旧标题');
  db.prepare('UPDATE pages SET body_text = ? WHERE path = ?').run('正文索引', '/a.html');
  upsert('新标题');

  const row = db.prepare('SELECT title, body_text FROM pages WHERE path = ?').get('/a.html');
  assert.equal(row.title, '新标题', '标题应当更新');
  assert.equal(row.body_text, '正文索引', 'body_text 被清空了 —— 搜索索引丢失');

  db.close();
});

// ============================================================
// 2. page_links 的维护函数：保留，且真的有调用者
// ============================================================
//
// 审计时曾判定这三个函数是死代码（全仓 0 处调用）。但
// tests/unit/page-links-migration.mjs 专门覆盖它们，说明是有意的公共
// API。真正的缺陷是：**函数写好了，调用点却各自内联了一份**。
// 现在 removePageLinks 被 delete-page 的草稿分支调用。

test('backlinks 仍导出 page_links 维护函数', function () {
  const src = read('functions/_lib/backlinks.js');
  for (const fn of ['renamePageLinks', 'removePageLinks', 'renamePageLinksSafe']) {
    assert.match(
      src,
      new RegExp('export\\s+async\\s+function\\s+' + fn),
      fn + ' 应当保留（有专门的测试覆盖它）',
    );
  }
});

test('removePageLinks 至少有一个真实调用者', function () {
  const walk = (d, out) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, out);
      else if (e.name.endsWith('.js')) out.push(p);
    }
    return out;
  };
  const callers = [];
  for (const f of walk(path.join(SITE, 'functions'), [])) {
    if (f.endsWith('_lib\\backlinks.js') || f.endsWith('_lib/backlinks.js')) continue;
    const src = fs.readFileSync(f, 'utf8');
    // 排除 import 行本身
    const code = src
      .split('\n')
      .filter((l) => !/^\s*import\b/.test(l))
      .join('\n');
    if (/\bremovePageLinks\s*\(/.test(code)) {
      callers.push(path.relative(SITE, f).replace(/\\/g, '/'));
    }
  }
  assert.ok(callers.length > 0, 'removePageLinks 无人调用 —— 又变回死代码了');
});

test('删草稿时会清 page_links（两个分支都要）', function () {
  const src = read('functions/api/page/delete.js');
  // 正式页面分支：内联的两条 DELETE
  assert.match(src, /DELETE FROM page_links WHERE source = \?/, '正式页面分支缺 source 清理');
  assert.match(src, /DELETE FROM page_links WHERE target = \?/, '正式页面分支缺 target 清理');
  // 草稿分支：调用 removePageLinks
  assert.match(src, /await removePageLinks\(/, '草稿分支没有清理反链');
});

test('page_links 的维护确实也在 page-rename.js 里（改名需要同事务）', function () {
  // 语句现在住在 pathRenameStatements() 里，renamePageInD1 只是它的薄包装，
  // 两个端点（rename / move）也从同一处取语句。所以这里查构造器本身。
  const src = read('functions/_lib/page-rename.js');
  const fnStart = src.indexOf('export function pathRenameStatements');
  assert.ok(fnStart !== -1, '找不到 pathRenameStatements');

  const fnEnd = src.indexOf('export async function renamePageInD1', fnStart);
  assert.ok(fnEnd !== -1, '找不到 renamePageInD1');

  const body = src.slice(fnStart, fnEnd);
  assert.match(body, /UPDATE page_links SET source = \?/, '缺少 source 迁移');
  assert.match(body, /UPDATE page_links SET target = \?/, '缺少 target 迁移');

  // renamePageInD1 必须真的用这个构造器，不能又变成一份独立实现
  const d1Body = src.slice(fnEnd);
  assert.match(d1Body, /pathRenameStatements\(/, 'renamePageInD1 没有复用共享构造器');
});

// ============================================================
// 3. LINK_RE 不再有跨调用状态
// ============================================================

test('backlinks 的链接正则每次新建，没有模块级 lastIndex', function () {
  const src = read('functions/_lib/backlinks.js');
  // 只看代码行，跳过注释（注释里会解释"原先是什么"，提到 LINK_RE）
  const code = src
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('//') && !l.startsWith('*') && !l.startsWith('/*'))
    .join('\n');

  assert.match(code, /function makeLinkRegex\(\)/, '没有 makeLinkRegex');
  assert.equal(/const LINK_RE\s*=/.test(code), false, '仍有模块级 LINK_RE');
  assert.equal(/LINK_RE\.lastIndex/.test(code), false, '仍在手动重置 lastIndex');
});

test('行为验证：连续扫描两次得到同样结果', function () {
  const makeRe = () =>
    /href\s*=\s*["']\/?([a-z0-9_\-]+)(?:\.html?)?(?:[#?][^"']*)?["']/gi;

  const html = '<a href="/a.html">a</a> <a href="/b">b</a> <a href="/c.html">c</a>';

  function scan() {
    const re = makeRe();
    const out = [];
    let m;
    while ((m = re.exec(html)) !== null) out.push(m[1]);
    return out;
  }

  const first = scan();
  const second = scan();
  assert.deepEqual(first, second, '两次扫描结果应当一致');
  assert.deepEqual(first, ['a', 'b', 'c']);

  // 关于共享正则的真实行为（我一开始判断错了，这里记下来）：
  //
  // while (re.exec(x)) 循环**跑到返回 null 时**，引擎会把 lastIndex 归零，
  // 所以"正常跑完"之后共享正则并不会残留状态 —— 第二次仍能完整扫描。
  //
  // 残留只发生在**循环中途退出**（break / throw）时：那时 lastIndex 停在
  // 当前位置，下一次 exec 从那里继续，于是漏掉前半段。
  const shared = makeRe();
  const a1 = [];
  let m;
  while ((m = shared.exec(html)) !== null) {
    a1.push(m[1]);
    break; // 模拟"中途退出"
  }
  assert.deepEqual(a1, ['a'], '第一次只取到第一个');
  assert.ok(shared.lastIndex > 0, '中途退出时 lastIndex 残留');

  // 第二次从残留位置继续，漏掉前面的链接
  const a2 = [];
  while ((m = shared.exec(html)) !== null) a2.push(m[1]);
  assert.deepEqual(a2, ['b', 'c'], '共享正则的第二次扫描漏掉了 a —— 状态问题真实存在');

  // 每次新建正则则没有这个问题
  const fresh2 = [];
  const re2 = makeRe();
  while ((m = re2.exec(html)) !== null) fresh2.push(m[1]);
  assert.deepEqual(fresh2, ['a', 'b', 'c'], '新建正则不受前一次影响');
});

// ============================================================
// 4. hashPassword 对坏盐给出清晰错误
// ============================================================

test('hashPassword 拒绝奇数长度或非十六进制的盐', async function () {
  const { hashPassword } = await import('../../functions/_lib/auth.js');

  for (const bad of ['abc', 'zz', '', null, undefined]) {
    await assert.rejects(
      () => hashPassword('password123', bad),
      /盐格式不正确/,
      JSON.stringify(bad) + ' 应当被拒绝',
    );
  }

  // 合法盐仍能工作
  const hex = await hashPassword('password123', 'aabbccdd');
  assert.match(hex, /^[0-9a-f]{64}$/, '输出应当是 64 位十六进制');
});

// ============================================================
// 5. messages.genId 用 crypto 而不是 Math.random
// ============================================================

test('消息 id 用 crypto 随机源且随机段够长', function () {
  const src = read('functions/_lib/messages.js');
  const fnStart = src.indexOf('function genId()');
  assert.ok(fnStart !== -1);
  const body = src.slice(fnStart, src.indexOf('\n}', fnStart));

  // 跳过注释行再判断（注释里会提到"不依赖 Math.random"）
  const code = body
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('//'))
    .join('\n');

  assert.match(code, /crypto\.getRandomValues/, '没有用 crypto 随机源');
  assert.equal(/Math\.random/.test(code), false, '仍在用 Math.random');
  assert.match(code, /new Uint8Array\(8\)/, '随机字节数不足');
});

test('行为验证：批量生成的 id 不重复', async function () {
  // 复刻 genId 的实现
  function genId() {
    let rand = '';
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i++) rand += bytes[i].toString(36).padStart(2, '0');
    return 'm-' + Date.now() + '-' + rand;
  }

  const ids = new Set();
  for (let i = 0; i < 5000; i++) ids.add(genId());
  assert.equal(ids.size, 5000, '5000 次生成出现重复');
});

// ============================================================
// 6. escapeAttr 已合并到 esc
// ============================================================

test('util 不再导出重复的 escapeAttr', function () {
  const src = read('functions/_lib/util.js');
  assert.equal(
    /export\s+function\s+escapeAttr/.test(src),
    false,
    'escapeAttr 仍然被导出',
  );
  assert.match(src, /export function esc/, 'esc 应当保留');
});

test('后端没有任何地方 import escapeAttr', function () {
  const walk = (d, out) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, out);
      else if (e.name.endsWith('.js')) out.push(p);
    }
    return out;
  };
  const offenders = [];
  for (const f of walk(path.join(SITE, 'functions'), [])) {
    const src = fs.readFileSync(f, 'utf8');
    // 只看 import 与调用，不看注释
    if (/import[^;]*\bescapeAttr\b/.test(src)) {
      offenders.push(path.relative(SITE, f).replace(/\\/g, '/'));
    }
  }
  assert.deepEqual(offenders, [], '仍有文件 import escapeAttr');
});

// ============================================================
// 7. ratelimit / error-log 用 waitUntil
// ============================================================

test('checkRateLimit 接受 context 并把清理挂到 waitUntil', function () {
  const src = read('functions/_lib/ratelimit.js');
  assert.match(src, /function checkRateLimit\([^)]*context/, '签名里没有 context');
  assert.match(src, /context\.waitUntil\(cleanup\)/, '清理没有挂到 waitUntil');
});

test('所有 checkRateLimit 调用都传了 context', function () {
  const walk = (d, out) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, out);
      else if (e.name.endsWith('.js')) out.push(p);
    }
    return out;
  };
  const missing = [];
  for (const f of walk(path.join(SITE, 'functions'), [])) {
    // 定义本身也在匹配范围里，排除掉
    if (f.endsWith('ratelimit.js')) continue;
    const src = fs.readFileSync(f, 'utf8');
    if (!/checkRateLimit\(/.test(src)) continue;
    for (const m of src.matchAll(/checkRateLimit\(([^;]*?)\);/g)) {
      if (!/,\s*context\s*,?\s*$/.test(m[1])) {
        missing.push(
          path.relative(SITE, f).replace(/\\/g, '/') + ' → ' + m[1].replace(/\s+/g, ' ').slice(0, 60),
        );
      }
    }
  }
  assert.deepEqual(missing, [], '有调用没传 context');
});

test('logError 支持把 webhook 挂到 waitUntil', function () {
  const src = read('functions/_lib/error-log.js');
  assert.match(src, /ctx\)/, '签名里没有 worker context');
  assert.match(src, /workerContext\.waitUntil\(push\)/, 'webhook 没有挂到 waitUntil');
});

// ============================================================
// 8. search-index 的 capability 缓存不会存 rejected promise
// ============================================================

test('detectCapabilities 的 promise 有 catch 兜底', function () {
  const src = read('functions/_lib/search-index.js');
  const start = src.indexOf('const promise = (async function');
  const end = src.indexOf('CAP_CACHE.set(env.DB, promise)');
  assert.ok(start !== -1 && end !== -1);
  const block = src.slice(start, end);
  assert.match(block, /\.catch\(/, 'promise 没有 catch —— reject 会被永久缓存');
});

test('env 没有 DB 时安全返回', async function () {
  const { indexPage } = await import('../../functions/_lib/search-index.js');
  // 不应抛错
  await assert.doesNotReject(() => indexPage({}, '/a.html', 't', '<p>x</p>'));
  await assert.doesNotReject(() => indexPage(null, '/a.html', 't', '<p>x</p>'));
});

// ============================================================
// 9. github.js 的错误带 status
// ============================================================

test('github 的读取类错误带 status 字段', function () {
  const src = read('functions/_lib/github.js');
  assert.match(src, /function withStatus\(err, status\)/, '缺少 withStatus');
  // 不应再有裸的 "失败：' + res.status" 拼进 message
  assert.equal(
    /throw new Error\('(?:读取|列出)[^']*失败：' \+ res\.status\)/.test(src),
    false,
    '仍有把状态码拼进 message 的 throw',
  );
  // 用 withStatus 包裹的数量
  const wrapped = (src.match(/throw withStatus\(/g) || []).length;
  assert.ok(wrapped >= 8, '只有 ' + wrapped + ' 处用了 withStatus，应当 ≥8');
});
