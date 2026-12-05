// 复现：upsertPage 的 INSERT OR REPLACE 清空 body_text
//
// 用真实 SQLite 跑：建表 → 存一份 body_text → upsertPage → 看它还在不在。
// 跑法：node --test tests/unit/upsert-preserves-columns.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch (e) {
  // 老版本 node
}
const SKIP = !DatabaseSync;

// 与 pages.js 的 upsertPage 完全一致的语句
const INSERT_SQL =
  'INSERT OR REPLACE INTO pages ' +
  '(path, title, tags, author, author_id, date, co_authors, move_votes, move_vote_target, allow_move_by_admin, last_moved_at) ' +
  'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

function setup() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE pages (
      path TEXT PRIMARY KEY,
      title TEXT,
      tags TEXT,
      author TEXT,
      author_id INTEGER,
      date TEXT,
      co_authors TEXT,
      move_votes TEXT,
      move_vote_target TEXT,
      allow_move_by_admin INTEGER DEFAULT 0,
      last_moved_at INTEGER DEFAULT 0,
      body_text TEXT
    );
  `);
  return db;
}

function upsert(db, p) {
  db.prepare(INSERT_SQL).run(
    p.path,
    p.title || '',
    JSON.stringify(p.tags || []),
    p.author || '',
    p.authorId != null ? p.authorId : null,
    p.date || '',
    JSON.stringify(p.coAuthors || []),
    JSON.stringify(p.moveVotes || []),
    p.moveVoteTarget || null,
    p.allowMoveByAdmin ? 1 : 0,
    p.lastMovedAt || 0,
  );
}

test('INSERT OR REPLACE 会清空未列出的列（body_text）', { skip: SKIP }, function () {
  const db = setup();

  // 先插一条，模拟搜索索引已写入
  upsert(db, { path: '/regions.html', title: '区域', author: 'A', authorId: 1 });
  db.prepare('UPDATE pages SET body_text = ? WHERE path = ?').run('区域正文内容', '/regions.html');

  const before = db.prepare('SELECT body_text FROM pages WHERE path = ?').get('/regions.html');
  assert.equal(before.body_text, '区域正文内容', '前置条件：索引已写入');

  // 再 upsert 一次（用户保存页面时会走这条路径）
  upsert(db, { path: '/regions.html', title: '区域', author: 'A', authorId: 1 });

  const after = db.prepare('SELECT body_text FROM pages WHERE path = ?').get('/regions.html');
  console.log('  upsert 之后 body_text = ' + JSON.stringify(after.body_text));

  // 这就是缺陷：索引被清空
  assert.equal(
    after.body_text,
    null,
    '如果这里是 null，说明 upsert 清空了索引列（缺陷复现）',
  );

  db.close();
});

test('改用 UPSERT（ON CONFLICT DO UPDATE）可以保留 body_text', { skip: SKIP }, function () {
  const db = setup();

  const UPSERT_SQL =
    'INSERT INTO pages ' +
    '(path, title, tags, author, author_id, date, co_authors, move_votes, move_vote_target, allow_move_by_admin, last_moved_at) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
    'ON CONFLICT(path) DO UPDATE SET ' +
    'title = excluded.title, tags = excluded.tags, author = excluded.author, ' +
    'author_id = excluded.author_id, date = excluded.date, co_authors = excluded.co_authors, ' +
    'move_votes = excluded.move_votes, move_vote_target = excluded.move_vote_target, ' +
    'allow_move_by_admin = excluded.allow_move_by_admin, last_moved_at = excluded.last_moved_at';

  function upsert2(p) {
    db.prepare(UPSERT_SQL).run(
      p.path,
      p.title || '',
      JSON.stringify(p.tags || []),
      p.author || '',
      p.authorId != null ? p.authorId : null,
      p.date || '',
      JSON.stringify(p.coAuthors || []),
      JSON.stringify(p.moveVotes || []),
      p.moveVoteTarget || null,
      p.allowMoveByAdmin ? 1 : 0,
      p.lastMovedAt || 0,
    );
  }

  upsert2({ path: '/regions.html', title: '区域', author: 'A', authorId: 1 });
  db.prepare('UPDATE pages SET body_text = ? WHERE path = ?').run('区域正文内容', '/regions.html');

  upsert2({ path: '/regions.html', title: '新标题', author: 'A', authorId: 1 });

  const row = db.prepare('SELECT title, body_text FROM pages WHERE path = ?').get('/regions.html');
  console.log('  修复后 body_text = ' + JSON.stringify(row.body_text) + ', title = ' + row.title);

  assert.equal(row.body_text, '区域正文内容', '索引应当保留');
  assert.equal(row.title, '新标题', '其他列应当被更新');

  db.close();
});

test('drafts 表同样检查', { skip: SKIP }, function () {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE drafts (
      path TEXT PRIMARY KEY,
      id TEXT,
      title TEXT,
      tags TEXT,
      date TEXT,
      status TEXT,
      author TEXT,
      author_id INTEGER,
      theme TEXT,
      target_site TEXT
    );
  `);

  const SQL =
    'INSERT OR REPLACE INTO drafts ' +
    '(path, id, title, tags, date, status, author, author_id, theme, target_site) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

  db.prepare(SQL).run('drafts/x.html', 'id1', '标题', '[]', '', 'revision', 'A', 1, '', 'main');
  const before = db.prepare('SELECT * FROM drafts').get();
  db.prepare(SQL).run('drafts/x.html', 'id1', '标题2', '[]', '', 'revision', 'A', 1, '', 'main');
  const after = db.prepare('SELECT * FROM drafts').get();

  console.log('  drafts 的列: ' + Object.keys(before).join(', '));
  // drafts 表没有额外列，所以 REPLACE 暂时无害
  assert.equal(Object.keys(before).length, Object.keys(after).length);
  db.close();
});
