// 用真 SQLite 验证改名时 pages_fts 的同步
//
// Node 22+ 自带 node:sqlite，可以直接跑 FTS5 语法。
// 若运行时不支持，退化为仅做 SQL 语法检查。

import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch (e) {
  // 老版本 node
}

const SKIP = !DatabaseSync;

function setup(db) {
  db.exec(`
    CREATE TABLE pages (
      path TEXT PRIMARY KEY,
      title TEXT,
      body TEXT
    );
    CREATE VIRTUAL TABLE pages_fts USING fts5(path, title, body);
  `);
  // 用英文关键词：默认 unicode61 tokenizer 能切，中文需要额外分词器
  db.prepare('INSERT INTO pages (path, title, body) VALUES (?, ?, ?)').run(
    '/hub.html',
    'hub',
    'this body has a keyword alpha inside it',
  );
  db.prepare('INSERT INTO pages_fts (path, title, body) VALUES (?, ?, ?)').run(
    '/hub.html',
    'hub',
    'this body has a keyword alpha inside it',
  );
}

test('改名后 FTS 里的旧路径消失、新路径可搜到', { skip: SKIP }, function () {
  const db = new DatabaseSync(':memory:');
  setup(db);

  // 改名前后各搜一次
  const before = db
    .prepare('SELECT COUNT(*) AS n FROM pages_fts WHERE pages_fts MATCH ?')
    .get('alpha');
  assert.equal(before.n, 1, '改名之前应当能搜到');

  // ---- 执行与生产代码等价的语句 ----
  const fromFull = '/hub.html';
  const toFull = '/newhub.html';

  db.prepare('UPDATE pages SET path = ? WHERE path = ?').run(toFull, fromFull);
  db.prepare('DELETE FROM pages_fts WHERE path = ?').run(fromFull);
  // 用改好的 pages 行重建索引（body 用空串，与生产一致：改名时不重抓正文）
  db.prepare(
    'INSERT INTO pages_fts (path, title, body) SELECT path, title, ? FROM pages WHERE path = ?',
  ).run('', toFull);

  // 旧路径不该还留在 FTS 里
  const ghost = db.prepare('SELECT COUNT(*) AS n FROM pages_fts WHERE path = ?').get(fromFull);
  assert.equal(ghost.n, 0, 'FTS 里还留着旧路径，会变成搜不到的幽灵行');

  // 新路径存在
  const fresh = db.prepare('SELECT COUNT(*) AS n FROM pages_fts WHERE path = ?').get(toFull);
  assert.equal(fresh.n, 1, 'FTS 里没有新路径');

  // pages 与 FTS 能 JOIN 上（search.js 就是靠这个 JOIN）
  const joined = db
    .prepare(
      'SELECT COUNT(*) AS n FROM pages p JOIN pages_fts f ON p.path = f.path WHERE p.path = ?',
    )
    .get(toFull);
  assert.equal(joined.n, 1, 'pages 与 pages_fts JOIN 不上，页面会从搜索里消失');

  // 旧路径 JOIN 不上（页面从搜索里消失的形态）
  const oldJoin = db
    .prepare(
      'SELECT COUNT(*) AS n FROM pages p JOIN pages_fts f ON p.path = f.path WHERE p.path = ?',
    )
    .get(fromFull);
  assert.equal(oldJoin.n, 0);

  db.close();
});

test('改名不会丢掉同页的其它索引行', { skip: SKIP }, function () {
  const db = new DatabaseSync(':memory:');
  setup(db);
  // 再加一个无关页面
  db.prepare('INSERT INTO pages (path, title, body) VALUES (?, ?, ?)').run('/a.html', 'A', '甲');
  db.prepare('INSERT INTO pages_fts (path, title, body) VALUES (?, ?, ?)').run('/a.html', 'A', '甲');

  db.prepare('UPDATE pages SET path = ? WHERE path = ?').run('/b.html', '/hub.html');
  db.prepare('DELETE FROM pages_fts WHERE path = ?').run('/hub.html');
  db.prepare(
    'INSERT INTO pages_fts (path, title, body) SELECT path, title, ? FROM pages WHERE path = ?',
  ).run('', '/b.html');

  const total = db.prepare('SELECT COUNT(*) AS n FROM pages_fts').get();
  assert.equal(total.n, 2, '无关页面的索引行被弄丢了');

  db.close();
});

test('生产代码里的 renamePageInD1 包含 FTS 同步', function () {
  // 静态断言：防止以后又被删掉
  const src = fs.readFileSync(
    path.join(SITE, 'functions', '_lib', 'page-rename.js'),
    'utf8',
  );
  assert.match(src, /DELETE FROM pages_fts WHERE path = \?/, '缺少 FTS 删除');
  assert.match(src, /INSERT INTO pages_fts/, '缺少 FTS 重建');
  // 这段必须在 renamePageInD1 里（而不是别的地方）
  const fnStart = src.indexOf('export async function renamePageInD1');
  assert.ok(fnStart !== -1, '找不到 renamePageInD1');
  const fnEnd = src.indexOf('\n}', fnStart);
  const fnBody = src.slice(fnStart, fnEnd);
  assert.match(fnBody, /pages_fts/, 'FTS 同步不在 renamePageInD1 里');
});
