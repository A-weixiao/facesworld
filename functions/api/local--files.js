// ==============================================================
// functions/api/local--files.js
// GET  /api/local--files              列出已通过的图片 + 待审核（仅审核员）
// POST /api/local--files              上传图片（进入待审核状态）
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken, listDir, putBinaryFile, getFileMeta
} from '../_lib/github.js';
import { checkRateLimit } from '../_lib/ratelimit.js';
import { sendMessage } from '../_lib/messages.js';

const CACHE_TTL = 60;
const MAX_BYTES = 5 * 1024 * 1024;
const IMG_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i;

function pickReviewers(env, userId) {
  return env.DB.prepare(
    'SELECT id, username FROM users WHERE is_admin = 1 AND id != ? ' +
    'ORDER BY last_active_at DESC LIMIT 2'
  ).bind(userId).all();
}

// ---------- GET ----------
export async function onRequestGet(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  const isModerator = user && (user.is_owner || user.is_admin);

  const cache = caches.default;
  const cacheKey = new Request(
    new URL('/api/local--files', request.url).toString(),
    { method: 'GET' }
  );

  //  已通过列表走缓存
  var files = null;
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
      files = Array.isArray(list)
        ? list.filter(function (f) { return f && f.type === 'file' && f.name && IMG_EXT_RE.test(f.name); })
            .map(function (f) {
              return { name: f.name, url: '/local--files/' + f.name, size: f.size || 0 };
            })
        : [];
      files.sort(function (a, b) { return a.name.localeCompare(b.name, 'zh-CN'); });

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

  //  待审核列表仅审核员可见（不走缓存）
  var pending = [];
  if (isModerator) {
    try {
      const rows = await env.DB.prepare(
        'SELECT pending_path, final_name, uploader_id, uploader_name, created_at ' +
        'FROM file_reviews WHERE status = ? ORDER BY created_at DESC LIMIT 100'
      ).bind('pending').all();
      pending = (rows.results || []).map(function (r) {
        return {
          pendingPath: r.pending_path,
          url: '/' + r.pending_path,
          name: r.final_name,
          uploader: r.uploader_name,
          uploaderId: r.uploader_id,
          createdAt: r.created_at
        };
      });
    } catch (e) {}
  }

  return json({ files: files, pending: pending });
}

// ---------- POST ----------
export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const rl = await checkRateLimit(env, 'lfup:' + user.id, 24 * 60 * 60 * 1000, 20);
  if (!rl.ok) return json({ error: '今日上传已达上限（20 张/天）' }, 429);

  var cl = request.headers.get('content-length');
  if (cl && parseInt(cl, 10) > 8 * 1024 * 1024) {
    return json({ error: '请求过大' }, 413);
  }

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  var rawName = String(body.name || '').trim();
  var dataUrl = String(body.image || '');

  if (!rawName) return json({ error: '缺少文件名' }, 400);
  rawName = rawName.replace(/[\/\\?%*:|"<>]/g, '_').trim();

  var m = rawName.match(/\.(png|jpe?g|gif|webp|svg)$/i);
  if (!m) return json({ error: '只支持 png / jpg / gif / webp / svg' }, 400);

  var dm = dataUrl.match(/^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,([A-Za-z0-9+/=]+)$/);
  if (!dm) return json({ error: '图片格式不支持' }, 400);

  var base64 = dm[2];
  var approxBytes = Math.floor(base64.length * 3 / 4);
  if (approxBytes > MAX_BYTES) {
    return json({ error: '图片不能超过 5MB（当前约 ' + Math.round(approxBytes / 1024) + 'KB）' }, 400);
  }

  //  pending 路径唯一：上传者 id + 时间戳
  var ext = m[1].toLowerCase();
  var pendingName = user.id + '-' + Date.now() + '-' + rawName;
  var pendingPath = 'local--files-pending/' + pendingName;

  try {
    const token = await getInstallationToken(env);

    //  正式目录已有同名 → 拒绝（避免审核通过时冲突）
    var finalPath = 'local--files/' + rawName;
    const existing = await getFileMeta(token, finalPath);
    if (existing) {
      return json({ error: '该文件名已存在，请重命名后上传' }, 409);
    }

    //  写 pending
    await putBinaryFile(
      token,
      pendingPath,
      base64,
      'Pending review: ' + rawName + ' (by ' + user.username + ')'
    );

    //  找审核员
    const rv = await pickReviewers(env, user.id);
    var reviewerIds = (rv.results || []).map(function (r) { return r.id; });
    var reviewerNames = (rv.results || []).map(function (r) { return r.username; });

    if (!reviewerIds.length) {
      //  没有审核员——删除 pending 并返回错误
      try {
        const meta = await getFileMeta(token, pendingPath);
        if (meta) {
          const { deleteFile } = await import('../_lib/github.js');
          await deleteFile(token, pendingPath, 'Rollback: no reviewers', meta.sha);
        }
      } catch (e) {}
      return json({ error: '暂无可用的审核员。请联系站长任命至少一位管理员。' }, 503);
    }

    //  写审核记录
    await env.DB.prepare(
      'INSERT INTO file_reviews ' +
      '(pending_path, final_name, uploader_id, uploader_name, reviewer_ids, status, created_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(
      pendingPath, rawName, user.id, user.username,
      JSON.stringify(reviewerIds), 'pending', Date.now()
    ).run();

    //  通知审核员
    var msg = '有新的图片待审核：' + rawName + '\n' +
              '上传者：' + user.username + '\n' +
              '请在「本地文件」页面审核。';

    for (var i = 0; i < reviewerIds.length; i++) {
      await sendMessage(env, reviewerIds[i], msg, null);
    }

    //  通知上传者
    await sendMessage(env, user.id,
      '您上传的图片「' + rawName + '」已提交审核，请等待。',
      null
    );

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