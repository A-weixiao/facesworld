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
  // 匹配站内图片引用。前导限定为"字符串开头或非字母数字字符"：
  //   - 允许中文/标点/括号/空白紧邻（原实现用 lookbehind 要求引号或空白，会漏中文）
  //   - 排除域名后缀（如 https://x.com/forum-images/... 中的路径）
  // 误匹配只会让更多路径被标记为"已引用"——保守方向的错误，不会误删有效图片。
  const re = /(?:^|[^a-zA-Z0-9])(\/forum-images\/[a-zA-Z0-9_\-\.]+\.(?:png|jpe?g|gif|webp))/gi;
  const seen = {};
  let m;
  while ((m = re.exec(text)) !== null) {
    seen[m[1].replace(/^\//, '')] = 1;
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
    let avatarsDeleted = 0;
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
      let draftsLoaded = false;
      const officialDrafts = {};
      try {
        const dRes = await env.DB.prepare('SELECT path FROM drafts').all();
        (dRes.results || []).forEach(function(d) {
          if (d && d.path) officialDrafts[d.path] = 1;
        });
        draftsLoaded = true;
      } catch (e) {
        console.warn('[cleanup] 读 drafts 表失败:', e.message);
      }

      // drafts 表读失败时跳过 edit-copy 清理 —— 否则 officialDrafts 为空，
      // 所有 edit-copy 都会被当成孤儿删掉。宁可漏清理一轮，不可误删。
      const files = draftsLoaded ? await listDir(token, 'drafts') : null;
      if (Array.isArray(files)) {
        for (let fi = 0; fi < files.length; fi++) {
          const f = files[fi];
          if (!f || f.type !== 'file') continue;
          // 匹配新旧两种 edit-copy 命名
          if (!/-edit-[a-z0-9]+\.html?$/i.test(f.name)) continue;
          // 已在 drafts 表里 → 是活跃草稿，不删
          if (officialDrafts['drafts/' + f.name]) continue;
          // 不在 drafts 表里 → 孤儿。
          // 不再依赖文件名里的时间戳判断年龄 —— UUID 格式没有时间信息。
          // 表里查不到就删，安全：所有正常创建的 edit-copy 都会写进 drafts 表。
          orphanDrafts.push({ path: 'drafts/' + f.name, sha: f.sha });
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

    // 3.6 清理孤儿头像（avatars/user-{id}.{ext}）
    // 场景：用户替换头像时扩展名变化（png → jpg）→ 旧文件变孤儿；
    //      上传新头像成功但删旧文件失败 → 旧文件残留。
    const orphanAvatars = [];
    try {
      const avatarFiles = await listDir(token, 'avatars');
      if (Array.isArray(avatarFiles)) {
        // 拿所有用户仍在使用中的头像路径
        const avatarRows = await env.DB.prepare(
          'SELECT avatar_url FROM users WHERE avatar_url IS NOT NULL'
        ).all();
        const inUse = {};
        (avatarRows.results || []).forEach(function (r) {
          if (!r.avatar_url) return;
          const clean = String(r.avatar_url).replace(/^\//, '').split('?')[0];
          if (/^avatars\/user-\d+\.(png|jpe?g|gif|webp)$/i.test(clean)) {
            inUse[clean] = 1;
          }
        });

        for (let ai = 0; ai < avatarFiles.length; ai++) {
          const f = avatarFiles[ai];
          if (!f || f.type !== 'file') continue;
          if (!/^user-\d+\.(png|jpe?g|gif|webp)$/i.test(f.name)) continue;
          const rel = 'avatars/' + f.name;
          if (inUse[rel]) continue;
          orphanAvatars.push({ path: rel, sha: f.sha });
        }
      }
    } catch (e) {
      console.warn('[cleanup] 扫描孤儿头像失败:', e.message);
    }

    for (let ai = 0; ai < orphanAvatars.length; ai++) {
      try {
        await deleteFile(
          token,
          orphanAvatars[ai].path,
          'Cleanup orphan avatar: ' + orphanAvatars[ai].path,
          orphanAvatars[ai].sha
        );
        avatarsDeleted++;
      } catch (e) {
        failed.push({ path: orphanAvatars[ai].path, error: e.message });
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
      draftsDeleted: draftsDeleted,
      avatarsDeleted: avatarsDeleted
    });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}