// pages 表的 D1 封装
// 依赖：mirror.js / github.js / util.js
//
// 所有页面读写均经此文件。pages.json 已降级为镜像文件，由
// dumpToGitHub 定期导出，不参与读取。
//
// 导出：
//   rowToPage / listPages / getPage / listPagesByAuthor
//   upsertPage / deletePage / renamePage / clearAllPages
//   dumpToGitHub / scheduleMirror

import { makeScheduler } from './mirror.js';
import { getFileMeta, putFile } from './github.js';
import { formatJsonArray, safeJsonParse } from './util.js';

const PAGES_FILE = 'json/pages.json';

export function rowToPage(row) {
  if (!row) return null;
  return {
    path: row.path,
    title: row.title || '',
    tags: safeJsonParse(row.tags, []),
    author: row.author || '',
    authorId: row.author_id != null ? row.author_id : null,
    date: row.date || '',
    coAuthors: safeJsonParse(row.co_authors, []),
    moveVotes: safeJsonParse(row.move_votes, []),
    moveVoteTarget: row.move_vote_target || null,
    allowMoveByAdmin: !!row.allow_move_by_admin,
    lastMovedAt: row.last_moved_at || 0,
  };
}

export async function listPages(env) {
  const res = await env.DB.prepare('SELECT * FROM pages ORDER BY date DESC').all();
  return (res.results || []).map(rowToPage);
}

export async function getPage(env, pagePath) {
  const p = String(pagePath || '').replace(/^\//, '');
  const full = '/' + p;
  const row = await env.DB.prepare('SELECT * FROM pages WHERE path = ?').bind(full).first();
  return rowToPage(row);
}

export async function listPagesByAuthor(env, authorId) {
  const res = await env.DB.prepare('SELECT * FROM pages WHERE author_id = ? ORDER BY date DESC')
    .bind(authorId)
    .all();
  return (res.results || []).map(rowToPage);
}

export async function upsertPage(env, page) {
  const p = page || {};
  const row = {
    path: p.path,
    title: p.title || '',
    tags: JSON.stringify(p.tags || []),
    author: p.author || '',
    author_id: p.authorId != null ? p.authorId : null,
    date: p.date || '',
    co_authors: JSON.stringify(p.coAuthors || []),
    move_votes: JSON.stringify(p.moveVotes || []),
    move_vote_target: p.moveVoteTarget || null,
    allow_move_by_admin: p.allowMoveByAdmin ? 1 : 0,
    last_moved_at: p.lastMovedAt || 0,
  };

  await env.DB.prepare(
    'INSERT OR REPLACE INTO pages ' +
      '(path, title, tags, author, author_id, date, co_authors, move_votes, move_vote_target, allow_move_by_admin, last_moved_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(
      row.path,
      row.title,
      row.tags,
      row.author,
      row.author_id,
      row.date,
      row.co_authors,
      row.move_votes,
      row.move_vote_target,
      row.allow_move_by_admin,
      row.last_moved_at,
    )
    .run();
}

export async function deletePage(env, pagePath) {
  const p = String(pagePath || '').replace(/^\//, '');
  const full = '/' + p;
  await env.DB.prepare('DELETE FROM pages WHERE path = ?').bind(full).run();
}

export async function renamePage(env, oldPath, newPath) {
  const oldFull = '/' + String(oldPath || '').replace(/^\//, '');
  const newFull = '/' + String(newPath || '').replace(/^\//, '');
  await env.DB.prepare('UPDATE pages SET path = ? WHERE path = ?').bind(newFull, oldFull).run();
}

export async function clearAllPages(env) {
  await env.DB.prepare('DELETE FROM pages').run();
}

// 字段顺序固定，便于人工 diff 镜像文件
function pageToJsonEntry(p) {
  const o = {};
  o.path = p.path;
  o.title = p.title || '';
  o.tags = Array.isArray(p.tags) ? p.tags : [];
  o.author = p.author || '';
  if (p.authorId != null) o.authorId = p.authorId;
  o.date = p.date || '';
  if (Array.isArray(p.coAuthors) && p.coAuthors.length > 0) {
    o.coAuthors = p.coAuthors;
  }
  if (Array.isArray(p.moveVotes) && p.moveVotes.length > 0) {
    o.moveVotes = p.moveVotes;
  }
  if (p.moveVoteTarget) o.moveVoteTarget = p.moveVoteTarget;
  if (p.allowMoveByAdmin) o.allowMoveByAdmin = true;
  if (p.lastMovedAt) o.lastMovedAt = p.lastMovedAt;
  return o;
}

// 导出 D1 数据为 pages.json
//
// e2e 测试页面（/e2e-*.html）不写入镜像，避免测试污染 git 历史。
// 这类页面的真实数据仍在 D1 中，测试代码通过 API 读写。
export async function dumpToGitHub(token, env) {
  const pages = await listPages(env);

  const clean = pages.filter(function (p) {
    return !/^\/e2e-[a-z0-9-]+\.html?$/.test(p.path || '');
  });

  const entries = clean.map(pageToJsonEntry);
  const content = formatJsonArray(entries);

  const meta = await getFileMeta(token, PAGES_FILE);
  await putFile(
    token,
    PAGES_FILE,
    content,
    'Sync pages.json from D1 (' + clean.length + ' entries)',
    meta ? meta.sha : null,
  );

  return { count: clean.length };
}

export const scheduleMirror = makeScheduler('last_pages_mirror', 'pages', dumpToGitHub);
