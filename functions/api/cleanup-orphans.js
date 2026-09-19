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
  getInstallationToken, getFileMeta, deleteFile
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
      // ★ 从 D1 读评论内容
      const res = await env.DB.prepare(
        'SELECT content FROM forum_comments'
      ).all();
      (res.results || []).forEach(function(r) {
        if (r && typeof r.content === 'string') {
          extractForumImageUrls(r.content).forEach(function(p) {
            referenced[p] = 1;
          });
        }
      });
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
    var deleted = 0;          // ★ 提前声明
    var draftsDeleted = 0;    // ★ 提前声明
    var failed = [];          // ★ 提前声明

    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var isReferenced = !!referenced[r.path];
      if (!isReferenced) {
        if (now - r.created_at > GRACE_MS) {
          toDelete.push(r);
        }
      }
    }

    // ---- 3.5 清理孤立的 drafts/*-edit-*.html ----
    var orphanDrafts = [];
    try {
      // 读 drafts.json 拿到"正式"草稿列表
      const draftsRaw = await getFileRaw(token, 'drafts.json');
      var officialDrafts = {};
      if (draftsRaw) {
        try {
          var draftsArr = JSON.parse(draftsRaw);
          if (Array.isArray(draftsArr)) {
            draftsArr.forEach(function(d) {
              if (d && d.path) officialDrafts[d.path] = 1;
            });
          }
        } catch (e) {}
      }

      // 列出 drafts/ 目录
      const listRes = await fetch(
        'https://api.github.com/repos/A-weixiao/facesworld/contents/drafts?ref=main',
        {
          headers: {
            'Authorization': 'token ' + token,
            'Accept': 'application/vnd.github.v3+json',
            'User-Agent': 'facesworld-site'
          }
        }
      );

      if (listRes.ok) {
        const files = await listRes.json();
        var now2 = Date.now();
        for (var fi = 0; fi < files.length; fi++) {
          var f = files[fi];
          if (!f || f.type !== 'file') continue;
          if (!/-edit-\d+\.html?$/i.test(f.name)) continue;
          if (officialDrafts['drafts/' + f.name]) continue;
          // 检查文件更新时间（GitHub 不直接给 mtime，用 name 里的 timestamp）
          var m = f.name.match(/-edit-(\d+)\.html?$/i);
          if (m) {
            var ts = parseInt(m[1], 10);
            if (now2 - ts > GRACE_MS) {
              orphanDrafts.push({ path: 'drafts/' + f.name, sha: f.sha });
            }
          }
        }
      }
    } catch (e) {
      console.warn('[cleanup] 扫描孤立草稿失败:', e.message);
    }

    // 删除孤立草稿
    for (var di = 0; di < orphanDrafts.length; di++) {
      try {
        await deleteFile(
          token,
          orphanDrafts[di].path,
          'Cleanup orphan edit-copy: ' + orphanDrafts[di].path,
          orphanDrafts[di].sha
        );
        draftsDeleted++;
      } catch (e) {
        failed.push({ path: orphanDrafts[di].path, error: e.message });
      }
    }

    // ---- 4. 执行删除 ----
    var slice = toDelete.slice(0, MAX_DELETE_PER_RUN);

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
      failed: failed,
      draftsDeleted: draftsDeleted
    });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}