// ==============================================================
// functions/_lib/local--files.js
// local--files 目录的元数据与引用计数
// ==============================================================

import { listPages } from './pages.js';
import { getFileRaw } from './github.js';

const IMG_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i;
//  文件名可能含空格、单引号（比如 "Face's World板式头图.png"）
//  只排除真正会"终止 URL"的字符：双引号、单引号、<、>、)、换行
const REF_RE = /\/local--files\/([^"'<>)\n]+)/g;

export function isImageFile(name) {
  return IMG_EXT_RE.test(name);
}

export async function upsertMeta(env, name, uploader) {
  await env.DB.prepare(
    'INSERT INTO local_files (name, uploader_id, uploader_name, uploaded_at, ref_count, ref_updated_at) ' +
    'VALUES (?, ?, ?, ?, 0, 0) ' +
    'ON CONFLICT(name) DO UPDATE SET uploader_id = excluded.uploader_id, uploader_name = excluded.uploader_name, uploaded_at = excluded.uploaded_at'
  ).bind(
    name,
    uploader ? uploader.id : null,
    uploader ? uploader.username : null,
    Date.now()
  ).run();
}

export async function loadMeta(env, names) {
  if (!Array.isArray(names) || names.length === 0) return {};
  var map = {};
  var BATCH = 100;
  for (var i = 0; i < names.length; i += BATCH) {
    var slice = names.slice(i, i + BATCH);
    var ph = slice.map(function () { return '?'; }).join(',');
    try {
      var stmt = env.DB.prepare(
        'SELECT name, uploader_id, uploader_name, uploaded_at, ref_count, ref_updated_at ' +
        'FROM local_files WHERE name IN (' + ph + ')'
      );
      //  spread 展开，等价于 stmt.bind(name1, name2, ...)
      //  不要用 .bind.apply(null, slice) —— this 会变成 null
      var res = await stmt.bind(...slice).all();
      (res.results || []).forEach(function (r) {
        map[r.name] = {
          uploader_id: r.uploader_id,
          uploader_name: r.uploader_name,
          uploaded_at: r.uploaded_at,
          ref_count: r.ref_count,
          ref_updated_at: r.ref_updated_at
        };
      });
    } catch (e) {
      //  不空吞 —— 下次出问题至少能在 Cloudflare 日志看到
      console.warn('[loadMeta] 查询失败:', e.message);
    }
  }
  return map;
}

export async function recountAll(env, token) {
  var counts = {};

  function scan(text) {
    if (!text) return;
    REF_RE.lastIndex = 0;
    var m;
    while ((m = REF_RE.exec(text)) !== null) {
      var name;
      try { name = decodeURIComponent(m[1]); }
      catch (e) { name = m[1]; }
      counts[name] = (counts[name] || 0) + 1;
    }
  }

  // 1. 扫描所有页面 HTML
  var pages = await listPages(env);
  for (var i = 0; i < pages.length; i++) {
    var path = String(pages[i].path || '').replace(/^\//, '');
    if (!/\.html?$/i.test(path)) continue;
    try {
      var html = await getFileRaw(token, path);
      if (html) scan(html);
    } catch (e) {}
  }

  // 2. 扫描所有评论
  var PAGE_SIZE = 500;
  var offset = 0;
  while (true) {
    var res = await env.DB.prepare(
      'SELECT content FROM forum_comments LIMIT ? OFFSET ?'
    ).bind(PAGE_SIZE, offset).all();
    var rows = res.results || [];
    if (rows.length === 0) break;
    rows.forEach(function (r) { if (r && typeof r.content === 'string') scan(r.content); });
    if (rows.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  // 3. 写回 D1
  var now = Date.now();
  var stmts = Object.keys(counts).map(function (name) {
    return env.DB.prepare(
      'INSERT INTO local_files (name, ref_count, ref_updated_at) VALUES (?, ?, ?) ' +
      'ON CONFLICT(name) DO UPDATE SET ref_count = excluded.ref_count, ref_updated_at = excluded.ref_updated_at'
    ).bind(name, counts[name], now);
  });

  // 把没被引用过的文件归零
  var res2 = await env.DB.prepare('SELECT name FROM local_files').all();
  (res2.results || []).forEach(function (r) {
    if (!(r.name in counts)) {
      stmts.push(
        env.DB.prepare(
          'UPDATE local_files SET ref_count = 0, ref_updated_at = ? WHERE name = ?'
        ).bind(now, r.name)
      );
    }
  });

  var BATCH = 100;
  for (var j = 0; j < stmts.length; j += BATCH) {
    await env.DB.batch(stmts.slice(j, j + BATCH));
  }

  return { files: Object.keys(counts).length, total: stmts.length };
}