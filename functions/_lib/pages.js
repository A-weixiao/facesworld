// pages 表的 D1 封装。所有读写走这里，不再直接读 pages.json
// pages.json 降级为镜像文件（dumpToGitHub），前端读的是这个静态文件

import { getFileMeta, putFile, safeUpdate } from './github.js';

const PAGES_FILE = 'pages.json';

function safeJsonParse(s, fallback) {
  if (s == null) return fallback;
  try {
    const v = JSON.parse(s);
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

export async function renamePage(env, oldPath, newPath) {
  const oldFull = '/' + String(oldPath || '').replace(/^\//, '');
  const newFull = '/' + String(newPath || '').replace(/^\//, '');
  await env.DB.prepare(
    'UPDATE pages SET path = ? WHERE path = ?'
  ).bind(newFull, oldFull).run();
}

export async function clearAllPages(env) {
  await env.DB.prepare('DELETE FROM pages').run();
}

// 字段顺序固定，方便人工 diff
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

function formatJsonArray(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return '[]\n';
  return '[\n' +
    arr.map(function(item) { return '  ' + JSON.stringify(item); }).join(',\n') +
    '\n]\n';
}

export async function dumpToGitHub(token, env) {
  const pages = await listPages(env);
  const entries = pages.map(pageToJsonEntry);
  const content = formatJsonArray(entries);

  // 直接覆盖写，本地已算好完整 JSON，无需乐观锁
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

// 镜像降级：6 小时内最多一次，避免高频写打爆 GitHub API
const MIRROR_INTERVAL_MS = 6 * 60 * 60 * 1000;

export function scheduleMirror(token, env, context) {
  if (!context || typeof context.waitUntil !== 'function') return;
  context.waitUntil(
    (async function() {
      try {
        const now = Date.now();
        const row = await env.DB.prepare(
          "SELECT value FROM meta WHERE key = 'last_pages_mirror'"
        ).first();
        const last = row ? Number(row.value) || 0 : 0;

        if (now - last < MIRROR_INTERVAL_MS) return;

        // 先 dump 再写时间戳：dump 失败时下次请求会重试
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