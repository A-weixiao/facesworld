// GET  /api/local--files  列出已通过的图片（+ 待审核，仅审核员）
// POST /api/local--files  上传图片（进入待审核）

import {
  json, requireLogin, readJsonBody, checkContentLength
} from '../_lib/auth.js';
import {
  getInstallationToken, listDir, putBinaryFile, getFileMeta
} from '../_lib/github.js';
import { checkRateLimit } from '../_lib/ratelimit.js';
import { sendMessage } from '../_lib/messages.js';

// 缓存 15 秒：审核员通过图片后，用户刷新几次就能看到
// 更长的 TTL 会让"审核通过但列表没更新"的困惑变多
const CACHE_TTL = 15;
const MAX_BYTES = 5 * 1024 * 1024;
const IMG_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i;

function pickReviewers(env, userId) {
  // 站长（is_owner=1）也应当作为审核员候选。
  // transfer-owner.js 会把站长设为 is_admin=0，所以只查 is_admin 会漏掉站长，
  // 在"只有站长没有管理员"的站点上会导致上传/提交提示"暂无可用审核员"。
  return env.DB.prepare(
    'SELECT id, username FROM users WHERE (is_admin = 1 OR is_owner = 1) AND id != ? ' +
    'ORDER BY last_active_at DESC LIMIT 2'
  ).bind(userId).all();
}

export async function onRequestGet(context) {
  const { request, env } = context;

  const cache = caches.default;
  // ?v=2：加了 uploader 字段，必须换 key 让旧缓存失效
  const cacheKey = new Request(
    new URL('/api/local--files?v=2', request.url).toString(),
    { method: 'GET' }
  );

  let files = null;
  try {
    const cached = await cache.match(cacheKey);
    if (cached) {
      const obj = await cached.json();
      files = obj.files;
    }
  } catch (e) {}

  if (!files) {
    try {
      const token = await getInstallationToken(env);
      const list = await listDir(token, 'local--files');
      const rawFiles = Array.isArray(list)
        ? list.filter(function(f) { return f && f.type === 'file' && f.name && IMG_EXT_RE.test(f.name); })
            .map(function(f) {
              return { name: f.name, url: '/local--files/' + f.name, size: f.size || 0 };
            })
        : [];
      rawFiles.sort(function(a, b) { return a.name.localeCompare(b.name, 'zh-CN'); });

      // 批量查上传者
      const uploaderMap = {};
      if (rawFiles.length) {
        try {
          const names = rawFiles.map(function(f) { return f.name; });
          // D1 参数上限较宽，但一次 200 个更安全
          const CHUNK = 200;
          for (let i = 0; i < names.length; i += CHUNK) {
            const slice = names.slice(i, i + CHUNK);
            const ph = slice.map(function() { return '?'; }).join(',');
            const rows = await env.DB.prepare(
              'SELECT name, uploader_id, uploader_name FROM local_files WHERE name IN (' + ph + ')'
            ).bind.apply(null, slice).all();
            (rows.results || []).forEach(function(r) {
              uploaderMap[r.name] = {
                uploaderId: r.uploader_id,
                uploaderName: r.uploader_name
              };
            });
          }
        } catch (e) {
          console.warn('[local--files] 查 uploader 失败:', e.message);
        }
      }

      files = rawFiles.map(function(f) {
        const u = uploaderMap[f.name] || {};
        return {
          name: f.name,
          url: f.url,
          size: f.size,
          uploaderId: u.uploaderId != null ? u.uploaderId : null,
          uploaderName: u.uploaderName || null
        };
      });

      const resp = new Response(JSON.stringify({ files: files }), {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=' + CACHE_TTL
        }
      });
      try { context.waitUntil(cache.put(cacheKey, resp.clone())); } catch (e) {}
    } catch (e) {
      return json({ error: e.message || String(e) }, 500);
    }
  }

  return json({ files: files });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const rl = await checkRateLimit(env, 'lfup:' + user.id, 24 * 60 * 60 * 1000, 20);
  if (!rl.ok) return json({ error: '今日上传已达上限（20 张/天）' }, 429);

  const clErr = checkContentLength(request, 8 * 1024 * 1024);
  if (clErr) return clErr;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  let rawName = String(body.name || '').trim();
  const dataUrl = String(body.image || '');

  if (!rawName) return json({ error: '缺少文件名' }, 400);
  rawName = rawName.replace(/[\/\\?%*:|"<>]/g, '_').trim();

  const m = rawName.match(/\.(png|jpe?g|gif|webp|svg)$/i);
  if (!m) return json({ error: '只支持 png / jpg / gif / webp / svg' }, 400);

  const dm = dataUrl.match(/^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,([A-Za-z0-9+/=]+)$/);
  if (!dm) return json({ error: '图片格式不支持' }, 400);

  const base64 = dm[2];
  const approxBytes = Math.floor(base64.length * 3 / 4);
  if (approxBytes > MAX_BYTES) {
    return json({ error: '图片不能超过 5MB（当前约 ' + Math.round(approxBytes / 1024) + 'KB）' }, 400);
  }

  // pending 路径唯一：上传者 id + 时间戳
  const pendingName = user.id + '-' + Date.now() + '-' + rawName;
  const pendingPath = 'local--files-pending/' + pendingName;

  try {
    const token = await getInstallationToken(env);

    // 正式目录已有同名 → 拒绝，避免审核通过时冲突
    const finalPath = 'local--files/' + rawName;
    const existing = await getFileMeta(token, finalPath);
    if (existing) {
      return json({ error: '该文件名已存在，请重命名后上传' }, 409);
    }

    await putBinaryFile(
      token,
      pendingPath,
      base64,
      'Pending review: ' + rawName + ' (by ' + user.username + ')'
    );

    const rv = await pickReviewers(env, user.id);
    const reviewerIds = (rv.results || []).map(function(r) { return r.id; });
    const reviewerNames = (rv.results || []).map(function(r) { return r.username; });

    if (!reviewerIds.length) {
      // 没有审核员 → 删 pending 并返回错误
      try {
        const meta = await getFileMeta(token, pendingPath);
        if (meta) {
          const { deleteFile } = await import('../_lib/github.js');
          await deleteFile(token, pendingPath, 'Rollback: no reviewers', meta.sha);
        }
      } catch (e) {}
      return json({ error: '暂无可用的审核员。请联系站长任命至少一位管理员。' }, 503);
    }

    await env.DB.prepare(
      'INSERT INTO file_reviews ' +
      '(pending_path, final_name, uploader_id, uploader_name, reviewer_ids, status, created_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(
      pendingPath, rawName, user.id, user.username,
      JSON.stringify(reviewerIds), 'pending', Date.now()
    ).run();

    const origin = new URL(request.url).origin;
    const reviewUrl = origin + '/review#path=' + encodeURIComponent(pendingPath);
    const msg = '有新的图片待审核：' + rawName + '\n' +
                '上传者：' + user.username + '\n' +
                '审核链接：' + reviewUrl;

    for (let i = 0; i < reviewerIds.length; i++) {
      context.waitUntil(sendMessage(env, reviewerIds[i], msg, null));
    }

    context.waitUntil(sendMessage(env, user.id,
      '您上传的图片「' + rawName + '」已提交审核，请等待。',
      null
    ));

    return json({
      success: true,
      pending: true,
      name: rawName,
      reviewers: reviewerNames,
      message: '已提交审核'
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}