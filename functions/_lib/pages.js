// ==============================================================
// functions/_lib/pages.js
// pages.json 的 D1 版本
//
//  设计目标：
//    · 所有读写 pages 数据的代码走这里，不再直接读 pages.json
//    · 保留和 pages.json 完全一致的数据结构（前端零改动）
//    · 提供把 D1 内容 dump 回 pages.json 的镜像工具
//
//  前端仍读 /pages.json（静态文件），由 dumpToGitHub 保持同步。
// ==============================================================

import { getFileMeta, putFile, safeUpdate } from './github.js';

const PAGES_FILE = 'pages.json';

// ============================================================
// 字段映射：DB row ↔ JS 对象
// ============================================================

function safeJsonParse(s, fallback) {
  if (s == null) return fallback;
  try {
    var v = JSON.parse(s);
    return v == null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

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
    lastMovedAt: row.last_moved_at || 0
  };
}

// ============================================================
// 读取
// ============================================================

export async function listPages(env) {
  const res = await env.DB.prepare(
    'SELECT * FROM pages ORDER BY date DESC'
  ).all();
  return (res.results || []).map(rowToPage);
}

export async function getPage(env, pagePath) {
  const p = String(pagePath || '').replace(/^\//, '');
  const full = '/' + p;
  const row = await env.DB.prepare(
    'SELECT * FROM pages WHERE path = ?'
  ).bind(full).first();
  return rowToPage(row);
}

export async function listPagesByAuthor(env, authorId) {
  const res = await env.DB.prepare(
    'SELECT * FROM pages WHERE author_id = ? ORDER BY date DESC'
  ).bind(authorId).all();
  return (res.results || []).map(rowToPage);
}

// ============================================================
// 写入
// ============================================================

export async function upsertPage(env, page) {
  const p = page || {};
  const row = {
    path: p.path,
    title: p.title || '',
    tags: JSON.stringify(p.tags || []),
    author: p.author || '',
    author_id: (p.authorId != null) ? p.authorId : null,
    date: p.date || '',
    co_authors: JSON.stringify(p.coAuthors || []),
    move_votes: JSON.stringify(p.moveVotes || []),
    move_vote_target: p.moveVoteTarget || null,
    allow_move_by_admin: p.allowMoveByAdmin ? 1 : 0,
    last_moved_at: p.lastMovedAt || 0
  };

  await env.DB.prepare(
    'INSERT OR REPLACE INTO pages ' +
    '(path, title, tags, author, author_id, date, co_authors, move_votes, move_vote_target, allow_move_by_admin, last_moved_at) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(
    row.path, row.title, row.tags, row.author, row.author_id, row.date,
    row.co_authors, row.move_votes, row.move_vote_target,
    row.allow_move_by_admin, row.last_moved_at
  ).run();
}

export async function deletePage(env, pagePath) {
  const p = String(pagePath || '').replace(/^\//, '');
  const full = '/' + p;
  await env.DB.prepare('DELETE FROM pages WHERE path = ?').bind(full).run();
}

// 路径变更（移动页面）
export async function renamePage(env, oldPath, newPath) {
  const oldFull = '/' + String(oldPath || '').replace(/^\//, '');
  const newFull = '/' + String(newPath || '').replace(/^\//, '');
  await env.DB.prepare(
    'UPDATE pages SET path = ? WHERE path = ?'
  ).bind(newFull, oldFull).run();
}

// 清空（仅迁移时用）
export async function clearAllPages(env) {
  await env.DB.prepare('DELETE FROM pages').run();
}

// ============================================================
// 把 D1 内容 dump 回 pages.json（前端仍读这个文件）
// ============================================================

// 保证字段顺序稳定，方便人工 diff
function pageToJsonEntry(p) {
  var o = {};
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

function formatJsonArray(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return '[]\n';
  return '[\n' +
    arr.map(function (item) { return '  ' + JSON.stringify(item); }).join(',\n') +
    '\n]\n';
}

export async function dumpToGitHub(token, env) {
  const pages = await listPages(env);
  const entries = pages.map(pageToJsonEntry);
  const content = formatJsonArray(entries);

  //  直接覆盖写 —— content 是本地算好的完整 JSON，
  //  不需要读旧文件做并发控制（谁先写谁后写都是同一份内容）
  const meta = await getFileMeta(token, PAGES_FILE);
  await putFile(
    token,
    PAGES_FILE,
    content,
    'Sync pages.json from D1 (' + pages.length + ' entries)',
    meta ? meta.sha : null
  );

  return { count: pages.length };
}

// ============================================================
// 便捷：写入后异步镜像回 pages.json
//   context.waitUntil 保证不阻塞响应
// ============================================================
//  镜像降级：6 小时内最多镜像一次
//  写操作频繁时不会每次都打 GitHub API
const MIRROR_INTERVAL_MS = 6 * 60 * 60 * 1000;

export function scheduleMirror(token, env, context) {
  if (!context || typeof context.waitUntil !== 'function') return;
  context.waitUntil(
    (async function () {
      try {
        const now = Date.now();
        const row = await env.DB.prepare(
          "SELECT value FROM meta WHERE key = 'last_pages_mirror'"
        ).first();
        const last = row ? Number(row.value) || 0 : 0;

        if (now - last < MIRROR_INTERVAL_MS) return;

        //  先 dump，成功后写时间戳
        //    并发场景下两次 dump 都会成功（内容相同，无害）
        //    dump 失败 → 时间戳不写，下次请求会重试
        await dumpToGitHub(token, env);

        await env.DB.prepare(
          "INSERT OR REPLACE INTO meta (key, value) VALUES ('last_pages_mirror', ?)"
        ).bind(String(now)).run();
      } catch (e) {
        console.error('[pages] 镜像失败:', e.message);
      }
    })()
  );
}