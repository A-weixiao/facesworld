// drafts 表的 D1 封装
// 依赖：mirror.js / github.js / util.js
//
// 与 pages.js 同构。drafts.json 已降级为镜像文件，由 dumpToGitHub
// 定期导出，不参与读取。
//
// 导出：
//   rowToDraft / listDrafts / listDraftsByAuthor / getDraft
//   upsertDraft / deleteDraft / clearAllDrafts
//   dumpToGitHub / scheduleDraftsMirror

import { makeScheduler } from './mirror.js';
import { getFileMeta, putFile } from './github.js';
import { formatJsonArray, safeJsonParse } from './util.js';

const DRAFTS_FILE = 'json/drafts.json';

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
    authorId: row.author_id != null ? row.author_id : null,
    theme: row.theme || '',
    target: row.target_site || 'main',
  };
}

function draftToJsonEntry(d) {
  const o = {};
  if (d.id) o.id = d.id;
  o.path = d.path;
  o.title = d.title || '';
  o.tags = Array.isArray(d.tags) ? d.tags : [];
  o.date = d.date || '';
  o.status = d.status || 'revision';
  o.author = d.author || '';
  if (d.authorId != null) o.authorId = d.authorId;
  if (d.theme) o.theme = d.theme;
  if (d.target && d.target !== 'main') o.target = d.target;
  return o;
}

export async function listDrafts(env) {
  const res = await env.DB.prepare('SELECT * FROM drafts ORDER BY date DESC').all();
  return (res.results || []).map(rowToDraft);
}

export async function listDraftsByAuthor(env, authorId) {
  const res = await env.DB.prepare('SELECT * FROM drafts WHERE author_id = ? ORDER BY date DESC')
    .bind(authorId)
    .all();
  return (res.results || []).map(rowToDraft);
}

export async function getDraft(env, draftPath) {
  const p = String(draftPath || '').replace(/^\//, '');
  const row = await env.DB.prepare('SELECT * FROM drafts WHERE path = ?').bind(p).first();
  return rowToDraft(row);
}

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
    author_id: d.authorId != null ? d.authorId : null,
    theme: d.theme || '',
    target_site: d.target || 'main',
  };

  // 用 UPSERT 而不是 INSERT OR REPLACE。
  //
  // REPLACE 的语义是 DELETE + INSERT：没有出现在列清单里的列会被重置成默认值。
  // 这里列清单只有 10 列，而 drafts 表可能有其它列（created_at / review_note /
  // 未来新增的字段）。pages.js 正是因为同样的写法把 body_text 清空过 ——
  // 那一轮的修复只改了 pages，drafts 原样留着。
  //
  // 虽然当前 SQL 只列出这 10 列、翻转后行为等价，但下次有人给 drafts 加列时，
  // REPLACE 会静默地把新列清掉，而且这种问题很难在生产上定位。
  await env.DB.prepare(
    'INSERT INTO drafts ' +
      '(path, id, title, tags, date, status, author, author_id, theme, target_site) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
      'ON CONFLICT(path) DO UPDATE SET ' +
      'id = excluded.id, title = excluded.title, tags = excluded.tags, ' +
      'date = excluded.date, status = excluded.status, author = excluded.author, ' +
      'author_id = excluded.author_id, theme = excluded.theme, ' +
      'target_site = excluded.target_site',
  )
    .bind(
      row.path,
      row.id,
      row.title,
      row.tags,
      row.date,
      row.status,
      row.author,
      row.author_id,
      row.theme,
      row.target_site,
    )
    .run();
}

export async function deleteDraft(env, draftPath) {
  const p = String(draftPath || '').replace(/^\//, '');
  await env.DB.prepare('DELETE FROM drafts WHERE path = ?').bind(p).run();
}

export async function clearAllDrafts(env) {
  await env.DB.prepare('DELETE FROM drafts').run();
}

// 导出 D1 数据为 drafts.json
//
// e2e 测试草稿（drafts/e2e-*）不写入镜像，避免每次测试都向 git 历史
// 添加一条同步 commit。这类草稿的真实数据仍在 D1 中，测试代码通过
// API 读写。
export async function dumpToGitHub(token, env) {
  const drafts = await listDrafts(env);

  const clean = drafts.filter(function (d) {
    return !/^drafts\/e2e-/.test(d.path || '');
  });

  const entries = clean.map(draftToJsonEntry);
  const content = formatJsonArray(entries);

  const meta = await getFileMeta(token, DRAFTS_FILE);
  await putFile(
    token,
    DRAFTS_FILE,
    content,
    'Sync drafts.json from D1 (' + clean.length + ' entries)',
    meta ? meta.sha : null,
  );

  return { count: clean.length };
}

export const scheduleDraftsMirror = makeScheduler('last_drafts_mirror', 'drafts', dumpToGitHub);
