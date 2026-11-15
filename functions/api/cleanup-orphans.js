// POST /api/cleanup-orphans
// 用途：清理孤儿图片、孤儿 edit-copy 草稿、孤儿头像
// 鉴权：Authorization: Bearer <CLEANUP_TOKEN>（环境变量）
// 调用方：GitHub Actions 定时任务（每日 UTC 03:00）
//
// 处理流程：
//   1. 读 forum_comments 收集所有被引用的 /forum-images/ 路径
//   2. 读 upload_log 逐条判断
//   3. 未被引用且已过 24 小时宽限期的记录 → 删 GitHub 文件 + D1 记录
//   4. 附带清理孤立 edit-copy 草稿与孤儿头像

import { json } from '../_lib/auth.js';
import { getInstallationToken, getFileMeta, deleteFile, listDir } from '../_lib/github.js';

// 上传后 24 小时内不清理，避免"上传成功但用户尚未发表评论"时被误删
const GRACE_MS = 24 * 60 * 60 * 1000;

// 单次运行最多删除的文件数，防止任务超时
const MAX_DELETE_PER_RUN = 200;

// 并发删除的分组大小
const DELETE_CONCURRENCY = 8;

// 从评论内容提取站内图片引用路径
//
// 前导字符限定为"字符串开头或非字母数字字符"。该选择的原因：
//
//   - 允许中文、标点、括号、空白等字符紧邻路径。原实现使用
//     lookbehind 要求前导为引号或空白，会漏掉中文语境下的引用。
//
//   - 排除域名后缀场景（例如 https://x.com/forum-images/... 中的
//     路径）。误匹配只会让更多路径被判定为"已引用"，属保守方向的
//     错误，不会导致有效图片被误删。
function extractForumImageUrls(text) {
  const re = /(?:^|[^a-zA-Z0-9])(\/forum-images\/[a-z0-9_\-]+\.(?:png|jpe?g|gif|webp))/gi;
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

    // 步骤 1：收集所有被引用的图片路径
    //
    // 采用 keyset 分页（按 id 递增）而非 OFFSET。在较大的表上 OFFSET
    // 随页数增加而变慢，keyset 分页每次只看 id > lastId 的记录，开销恒定。
    const referenced = {};
    try {
      const PAGE_SIZE = 500;
      let lastId = '';
      while (true) {
        const res = await env.DB.prepare(
          'SELECT id, content FROM forum_comments WHERE id > ? ORDER BY id LIMIT ?',
        )
          .bind(lastId, PAGE_SIZE)
          .all();
        const pageRows = res.results || [];
        if (pageRows.length === 0) break;

        pageRows.forEach(function (r) {
          if (r && typeof r.content === 'string') {
            extractForumImageUrls(r.content).forEach(function (p) {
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

    // 步骤 2：读 upload_log
    let rows = [];
    try {
      const res = await env.DB.prepare(
        'SELECT id, path, created_at FROM upload_log WHERE path IS NOT NULL',
      ).all();
      rows = res.results || [];
    } catch (e) {
      return json({ error: '读取 upload_log 失败：' + e.message }, 500);
    }

    // 步骤 3：判断每条记录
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

    // 步骤 3.5：清理孤立的 drafts/*-edit-*.html
    //
    // 判定依据：文件名匹配 edit-copy 命名规则，且不在 drafts 表中。
    // 所有正常创建的 edit-copy 都会写入 drafts 表，因此表外记录可视为孤儿。
    const orphanDrafts = [];
    try {
      let draftsLoaded = false;
      const officialDrafts = {};
      try {
        const dRes = await env.DB.prepare('SELECT path FROM drafts').all();
        (dRes.results || []).forEach(function (d) {
          if (d && d.path) officialDrafts[d.path] = 1;
        });
        draftsLoaded = true;
      } catch (e) {
        console.warn('[cleanup] 读 drafts 表失败:', e.message);
      }

      // drafts 表读取失败时跳过 edit-copy 清理。否则 officialDrafts
      // 为空，所有 edit-copy 都会被判定为孤儿而删除。宁可漏清理一轮，
      // 不可误删。
      const files = draftsLoaded ? await listDir(token, 'drafts') : null;
      if (Array.isArray(files)) {
        for (let fi = 0; fi < files.length; fi++) {
          const f = files[fi];
          if (!f || f.type !== 'file') continue;
          if (!/_edit_[a-z0-9]+\.html$/i.test(f.name)) continue;
          if (officialDrafts['drafts/' + f.name]) continue;
          // 不再依赖文件名中的时间戳判断年龄——UUID 格式无时间信息。
          // 表外记录即视为孤儿。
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
          orphanDrafts[di].sha,
        );
        draftsDeleted++;
      } catch (e) {
        failed.push({ path: orphanDrafts[di].path, error: e.message });
      }
    }

    // 步骤 3.6：清理孤儿头像（avatars/user-{id}.{ext}）
    //
    // 常见成因：
    //   - 用户替换头像时扩展名变化（png → jpg），旧文件变为孤儿
    //   - 上传新头像成功但删除旧文件失败，旧文件残留
    const orphanAvatars = [];
    try {
      const avatarFiles = await listDir(token, 'avatars');
      if (Array.isArray(avatarFiles)) {
        // 读取所有用户当前仍在使用的头像路径
        const avatarRows = await env.DB.prepare(
          'SELECT avatar_url FROM users WHERE avatar_url IS NOT NULL',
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
          orphanAvatars[ai].sha,
        );
        avatarsDeleted++;
      } catch (e) {
        failed.push({ path: orphanAvatars[ai].path, error: e.message });
      }
    }

    // 步骤 4：执行删除
    const slice = toDelete.slice(0, MAX_DELETE_PER_RUN);

    for (let start = 0; start < slice.length; start += DELETE_CONCURRENCY) {
      const batch = slice.slice(start, start + DELETE_CONCURRENCY);
      const results = await Promise.all(
        batch.map(async function (rec) {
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
        }),
      );
      results.forEach(function (r) {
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
      avatarsDeleted: avatarsDeleted,
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

// Pages 部署兼容：只导出 onRequestPost 的路由在本站的构建形态下不会被
// 注册（实测 POST 返回 404），而导出 onRequest 的路由正常。此处补一个
// 方法感知的分发入口，避免把 GET 也错误地送进 POST 处理器。
export async function onRequest(context) {
  const method = context.request.method;
  if (method !== 'POST') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'POST', 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  return onRequestPost(context);
}
