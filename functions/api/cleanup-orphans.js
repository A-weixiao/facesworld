// ==============================================================
// functions/api/cleanup-orphans.js
// POST /api/cleanup-orphans
// Header: Authorization: Bearer <CLEANUP_TOKEN>
//
// 清理孤儿图片：
//   1. 读 forums.json，收集所有被引用的 /forum-images/xxx
//   2. 读 upload_log，逐条判断
//   3. 未被引用 且 已过 24h 宽限期 → 删 GitHub 文件 + D1 记录
// ==============================================================

import { json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, getFileMeta, deleteFile
} from '../_lib/github.js';

const FORUM_FILE = 'forums.json';
const GRACE_MS = 24 * 60 * 60 * 1000;      // 24 小时
const MAX_DELETE_PER_RUN = 200;             // 单次上限，防超时
const DELETE_CONCURRENCY = 8;               // 并发数

function extractForumImageUrls(text) {
  var re = /\/forum-images\/[a-zA-Z0-9_\-\.]+\.(?:png|jpe?g|gif|webp)/gi;
  var seen = {};
  var m;
  while ((m = re.exec(text)) !== null) {
    seen[m[0].replace(/^\//, '')] = 1;
  }
  return Object.keys(seen);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  // ---- Token 校验 ----
  const authHeader = request.headers.get('Authorization') || '';
  const expected = 'Bearer ' + (env.CLEANUP_TOKEN || '');
  if (!env.CLEANUP_TOKEN || authHeader !== expected) {
    return json({ error: '未授权' }, 401);
  }

  try {
    const token = await getInstallationToken(env);

    // ---- 1. 收集所有被引用的图片路径 ----
    var referenced = {};
    try {
      const raw = await getFileRaw(token, FORUM_FILE);
      if (raw) {
        // ★ 大小告警
        if (raw.length > 500 * 1024) {
          console.warn('[cleanup] forums.json 已达 ' +
            Math.round(raw.length / 1024) + 'KB，需要迁移到 D1');
        }
        var data = JSON.parse(raw);
        if (data && typeof data === 'object') {
          Object.keys(data).forEach(function(key) {
            var list = data[key];
            if (!Array.isArray(list)) return;
            list.forEach(function(c) {
              if (!c || typeof c.content !== 'string') return;
              extractForumImageUrls(c.content).forEach(function(p) {
                referenced[p] = 1;
              });
            });
          });
        }
      }
    } catch (e) {
      return json({ error: '读取 forums.json 失败：' + e.message }, 500);
    }

    // ---- 2. 读 upload_log ----
    var rows = [];
    try {
      const res = await env.DB.prepare(
        'SELECT id, path, created_at FROM upload_log WHERE path IS NOT NULL'
      ).all();
      rows = res.results || [];
    } catch (e) {
      return json({ error: '读取 upload_log 失败：' + e.message }, 500);
    }

    // ---- 3. 判断每条记录 ----
    var now = Date.now();
    var toDelete = [];
    var markedReferenced = 0;

    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var isReferenced = !!referenced[r.path];
      if (!isReferenced) {
        if (now - r.created_at > GRACE_MS) {
          toDelete.push(r);
        }
      }
    }

    // ---- 4. 执行删除 ----
    var slice = toDelete.slice(0, MAX_DELETE_PER_RUN);
    var deleted = 0;
    var failed = [];

    // 分批并发删除
    for (var start = 0; start < slice.length; start += DELETE_CONCURRENCY) {
      var batch = slice.slice(start, start + DELETE_CONCURRENCY);
      var results = await Promise.all(batch.map(async function(rec) {
        try {
          var meta = await getFileMeta(token, rec.path);
          if (meta) {
            await deleteFile(token, rec.path, 'Cleanup orphan: ' + rec.path, meta.sha);
          }
          await env.DB.prepare('DELETE FROM upload_log WHERE id = ?').bind(rec.id).run();
          return { ok: true };
        } catch (e) {
          return { ok: false, path: rec.path, error: e.message };
        }
      }));
      results.forEach(function(r) {
        if (r.ok) deleted++;
        else failed.push({ path: r.path, error: r.error });
      });
    }

    return json({
      success: true,
      totalRecords: rows.length,
      referencedCount: Object.keys(referenced).length,
      markedReferenced: markedReferenced,
      orphansFound: toDelete.length,
      deletedThisRun: deleted,
      remaining: Math.max(0, toDelete.length - deleted),
      failed: failed
    });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}