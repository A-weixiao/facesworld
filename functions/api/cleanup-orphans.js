// POST /api/cleanup-orphans
// Header: Authorization: Bearer <CLEANUP_TOKEN>
//
// 清理孤儿图片：
//   1. 读 forum_comments 收集所有被引用的 /forum-images/xxx
//   2. 读 upload_log 逐条判断
//   3. 未被引用 且 已过 24h 宽限期 → 删 GitHub 文件 + D1 记录

import { json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileMeta, deleteFile, listDir
} from '../_lib/github.js';

const GRACE_MS = 24 * 60 * 60 * 1000;
const MAX_DELETE_PER_RUN = 200;   // 单次上限，防超时
const DELETE_CONCURRENCY = 8;

function extractForumImageUrls(text) {
  // 只匹配站内引用：前面是引号或空白，且不是某个域名的后缀
  const re = /(?<=["'\s])\/forum-images\/[a-zA-Z0-9_\-\.]+\.(?:png|jpe?g|gif|webp)(?=["'\s]|$)/gi;
  const seen = {};
  let m;
  while ((m = re.exec(text)) !== null) {
    seen[m[0].replace(/^\//, '')] = 1;
  }
  return Object.keys(seen);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const authHeader = request.headers.get('Authorization') || '';
  const expected = 'Bearer ' + (env.CLEANUP_TOKEN || '');
  if (!env.CLEANUP_TOKEN || authHeader !== expected) {
    return json({ error: '未授权' }, 401);
  }

  try {
    const token = await getInstallationToken(env);

    // 1. 收集所有被引用的图片路径（keyset 分页，按 id 递增）
    // 大表上 OFFSET 会越翻越慢，keyset 只看 id > lastId
    const referenced = {};
    try {
      const PAGE_SIZE = 500;
      let lastId = '';
      while (true) {
        const res = await env.DB.prepare(
          'SELECT id, content FROM forum_comments WHERE id > ? ORDER BY id LIMIT ?'
        ).bind(lastId, PAGE_SIZE).all();
        const pageRows = res.results || [];
        if (pageRows.length === 0) break;

        pageRows.forEach(function(r) {
          if (r && typeof r.content === 'string') {
            extractForumImageUrls(r.content).forEach(function(p) {
              referenced[p] = 1;
            });
          }
        });

        if (pageRows.length < PAGE_SIZE) break;
        lastId = pageRows[pageRows.length - 1].id;
      }
    } catch (e) {
      return json({ error: '读取 forum_comments 失败：' + e.message }, 500);
    }

    // 2. 读 upload_log
    let rows = [];
    try {
      const res = await env.DB.prepare(
        'SELECT id, path, created_at FROM upload_log WHERE path IS NOT NULL'
      ).all();
      rows = res.results || [];
    } catch (e) {
      return json({ error: '读取 upload_log 失败：' + e.message }, 500);
    }

    // 3. 判断每条记录
    const now = Date.now();
    const toDelete = [];
    let deleted = 0;
    let draftsDeleted = 0;
    const failed = [];

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const isReferenced = !!referenced[r.path];
      if (!isReferenced) {
        if (now - r.created_at > GRACE_MS) {
          toDelete.push(r);
        }
      }
    }

    // 3.5 清理孤立的 drafts/*-edit-*.html
    const orphanDrafts = [];
    try {
      const officialDrafts = {};
      try {
        const dRes = await env.DB.prepare('SELECT path FROM drafts').all();
        (dRes.results || []).forEach(function(d) {
          if (d && d.path) officialDrafts[d.path] = 1;
        });
      } catch (e) {
        console.warn('[cleanup] 读 drafts 表失败:', e.message);
      }

      const files = await listDir(token, 'drafts');
      if (Array.isArray(files)) {
        const now2 = Date.now();
        for (let fi = 0; fi < files.length; fi++) {
          const f = files[fi];
          if (!f || f.type !== 'file') continue;
          if (!/-edit-\d+\.html?$/i.test(f.name)) continue;
          if (officialDrafts['drafts/' + f.name]) continue;
          // GitHub 不直接给 mtime，用文件名里的 timestamp
          const m = f.name.match(/-edit-(\d+)\.html?$/i);
          if (m) {
            const ts = parseInt(m[1], 10);
            if (now2 - ts > GRACE_MS) {
              orphanDrafts.push({ path: 'drafts/' + f.name, sha: f.sha });
            }
          }
        }
      }
    } catch (e) {
      console.warn('[cleanup] 扫描孤立草稿失败:', e.message);
    }

    for (let di = 0; di < orphanDrafts.length; di++) {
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

    // 4. 执行删除
    const slice = toDelete.slice(0, MAX_DELETE_PER_RUN);

    for (let start = 0; start < slice.length; start += DELETE_CONCURRENCY) {
      const batch = slice.slice(start, start + DELETE_CONCURRENCY);
      const results = await Promise.all(batch.map(async function(rec) {
        try {
          const meta = await getFileMeta(token, rec.path);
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