// ==============================================================
// functions/_lib/drafts.js
// drafts.json 的 D1 版本
//
//  和 _lib/pages.js 同构：
//    · 所有读写走这里，不再直接读 drafts.json
//    · 保留和 drafts.json 完全一致的数据结构（前端零改动）
//    · dumpToGitHub 把 D1 内容写回 drafts.json（仅作备份）
// ==============================================================

import { getFileMeta, putFile } from './github.js';

const DRAFTS_FILE = 'drafts.json';

// ============================================================
// 工具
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

function formatJsonArray(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return '[]\n';
  return '[\n' +
    arr.map(function (item) { return '  ' + JSON.stringify(item); }).join(',\n') +
    '\n]\n';
}

// ============================================================
// 字段映射
// ============================================================

export function rowToDraft(row) {
  if (!row) return null;
  return {
    id: row.id || '',
    path: row.path,
    title: row.title || '',
    tags: safeJsonParse(row.tags, []),
    date: row.date || '',
    status: row.status || 'revision',
    author: row.author || '',
    authorId: row.author_id != null ? row.author_id : null
  };
}

function draftToJsonEntry(d) {
  var o = {};
  if (d.id) o.id = d.id;
  o.path = d.path;
  o.title = d.title || '';
  o.tags = Array.isArray(d.tags) ? d.tags : [];
  o.date = d.date || '';
  o.status = d.status || 'revision';
  o.author = d.author || '';
  if (d.authorId != null) o.authorId = d.authorId;
  return o;
}

// ============================================================
// 读取
// ============================================================

export async function listDrafts(env) {
  const res = await env.DB.prepare(
    'SELECT * FROM drafts ORDER BY date DESC'
  ).all();
  return (res.results || []).map(rowToDraft);
}

export async function listDraftsByAuthor(env, authorId) {
  const res = await env.DB.prepare(
    'SELECT * FROM drafts WHERE author_id = ? ORDER BY date DESC'
  ).bind(authorId).all();
  return (res.results || []).map(rowToDraft);
}

export async function getDraft(env, draftPath) {
  const p = String(draftPath || '').replace(/^\//, '');
  const row = await env.DB.prepare(
    'SELECT * FROM drafts WHERE path = ?'
  ).bind(p).first();
  return rowToDraft(row);
}

// ============================================================
// 写入
// ============================================================

export async function upsertDraft(env, draft) {
  const d = draft || {};
  const row = {
    path: String(d.path || '').replace(/^\//, ''),
    id: d.id || '',
    title: d.title || '',
    tags: JSON.stringify(d.tags || []),
    date: d.date || '',
    status: d.status || 'revision',
    author: d.author || '',
    author_id: (d.authorId != null) ? d.authorId : null
  };

  await env.DB.prepare(
    'INSERT OR REPLACE INTO drafts ' +
    '(path, id, title, tags, date, status, author, author_id) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(
    row.path, row.id, row.title, row.tags,
    row.date, row.status, row.author, row.author_id
  ).run();
}

export async function deleteDraft(env, draftPath) {
  const p = String(draftPath || '').replace(/^\//, '');
  await env.DB.prepare('DELETE FROM drafts WHERE path = ?').bind(p).run();
}

export async function clearAllDrafts(env) {
  await env.DB.prepare('DELETE FROM drafts').run();
}

// ============================================================
// 镜像：D1 → drafts.json（仅作备份）
// ============================================================

export async function dumpToGitHub(token, env) {
  const drafts = await listDrafts(env);
  const entries = drafts.map(draftToJsonEntry);
  const content = formatJsonArray(entries);

  //  直接覆盖写 —— content 本地算好，不需要乐观锁
  const meta = await getFileMeta(token, DRAFTS_FILE);
  await putFile(
    token,
    DRAFTS_FILE,
    content,
    'Sync drafts.json from D1 (' + drafts.length + ' entries)',
    meta ? meta.sha : null
  );

  return { count: drafts.length };
}

// ============================================================
// 便捷：写操作后异步镜像
// ============================================================

const MIRROR_INTERVAL_MS = 6 * 60 * 60 * 1000;

export function scheduleDraftsMirror(token, env, context) {
  if (!context || typeof context.waitUntil !== 'function') return;
  context.waitUntil(
    (async function () {
      try {
        const now = Date.now();
        const row = await env.DB.prepare(
          "SELECT value FROM meta WHERE key = 'last_drafts_mirror'"
        ).first();
        const last = row ? Number(row.value) || 0 : 0;

        if (now - last < MIRROR_INTERVAL_MS) return;

        await env.DB.prepare(
          "INSERT OR REPLACE INTO meta (key, value) VALUES ('last_drafts_mirror', ?)"
        ).bind(String(now)).run();

        await dumpToGitHub(token, env);
      } catch (e) {
        console.error('[drafts] 镜像失败:', e.message);
      }
    })()
  );
}