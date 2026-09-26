// ==============================================================
// functions/api/upload-forum-image.js
// POST /api/upload-forum-image   body: { image: 'data:image/png;base64,...' }
// 上传评论图片到 GitHub，返回可访问 URL
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken, putBinaryFile, getFileMeta, deleteFile } from '../_lib/github.js';

const MAX_BYTES = 2 * 1024 * 1024;
const ALLOWED = { png: 'png', jpeg: 'jpg', jpg: 'jpg', gif: 'gif', webp: 'webp' };

const RATE_SHORT_WINDOW_MS = 10 * 60 * 1000;   // 10 分钟
const RATE_SHORT_MAX = 10;
const RATE_LONG_WINDOW_MS = 24 * 60 * 60 * 1000;   // 24 小时
const RATE_LONG_MAX = 100;

export async function onRequestPost(context) {
  const { request, env } = context;

  //  content-length 预检：图片 2MB → base64 约 2.7MB，留些冗余
  // 有 content-length 才检查；无 header 的请求交给后续 base64 长度兜底
  var cl = request.headers.get('content-length');
  if (cl && parseInt(cl, 10) > 3 * 1024 * 1024) {
    return json({ error: '请求过大（超过 3MB）' }, 413);
  }

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  var now = Date.now();

  //  先 INSERT 占位 —— 把"检查"放到"插入"之后，让并发请求都经过 COUNT
  var rowId = null;
  try {
    var ins = await env.DB.prepare(
      'INSERT INTO upload_log (user_id, created_at) VALUES (?, ?)'
    ).bind(user.id, now).run();
    rowId = ins.meta && ins.meta.last_row_id;
  } catch (e) {
    console.warn('[upload] insert placeholder failed:', e.message);
    return json({ error: '服务暂时不可用，请稍后再试' }, 500);
  }

  //  检查（这次包含刚插入的这一条）
  try {
    var shortCount = await env.DB.prepare(
      'SELECT COUNT(*) as c FROM upload_log WHERE user_id = ? AND created_at > ?'
    ).bind(user.id, now - RATE_SHORT_WINDOW_MS).first();
    if (shortCount && shortCount.c > RATE_SHORT_MAX) {
      await rollbackPlaceholder(env, rowId);
      return json({ error: '上传过快，请稍后再试（10 分钟内最多 ' + RATE_SHORT_MAX + ' 张）' }, 429);
    }

    var longCount = await env.DB.prepare(
      'SELECT COUNT(*) as c FROM upload_log WHERE user_id = ? AND created_at > ?'
    ).bind(user.id, now - RATE_LONG_WINDOW_MS).first();
    if (longCount && longCount.c > RATE_LONG_MAX) {
      await rollbackPlaceholder(env, rowId);
      return json({ error: '今日上传已达上限（' + RATE_LONG_MAX + ' 张）' }, 429);
    }
  } catch (e) {
    //  检查失败 → 保守处理：删除占位 + 拒绝
    console.warn('[upload] rate check failed:', e.message);
    await rollbackPlaceholder(env, rowId);
    return json({ error: '服务暂时不可用，请稍后再试' }, 500);
  }

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const dataUrl = String(body.image || '');
  const m = dataUrl.match(/^data:image\/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return json({ error: '图片格式不支持' }, 400);

  const ext = ALLOWED[m[1]];
  const base64 = m[2];
  const approxBytes = Math.floor(base64.length * 3 / 4);
  if (approxBytes > MAX_BYTES) {
    return json({ error: '图片不能超过 2MB（当前约 ' + Math.round(approxBytes / 1024) + 'KB）' }, 400);
  }

  const rnd = crypto.randomUUID().replace(/-/g, '');   // 128 位熵
  const filePath = 'forum-images/' + rnd + '.' + ext;

  try {
    const token = await getInstallationToken(env);
    await putBinaryFile(
      token,
      filePath,
      base64,
      'Forum image by ' + user.username
    );

    // 上传成功 → 补 path
    if (rowId != null) {
      try {
        await env.DB.prepare(
          'UPDATE upload_log SET path = ? WHERE id = ?'
        ).bind(filePath, rowId).run();
      } catch (e) {
        //  回滚：删掉已上传的文件，避免成为永久孤图
        console.warn('[upload] update path failed, rolling back:', e.message);
        try {
          const meta = await getFileMeta(token, filePath);
          if (meta) await deleteFile(token, filePath, 'Rollback orphan: ' + filePath, meta.sha);
        } catch (e2) {
          console.error('[upload] rollback file failed:', filePath, e2.message);
        }
        try {
          await env.DB.prepare('DELETE FROM upload_log WHERE id = ?').bind(rowId).run();
        } catch (e2) {
          console.error('[upload] rollback db failed:', rowId, e2.message);
        }
        return json({ error: '上传失败，请重试' }, 500);
      }
    }

    return json({ success: true, url: '/' + filePath });
  } catch (e) {
    // 上传失败 → 删占位，不占用用户的 rate 配额
    if (rowId != null) {
      try {
        await env.DB.prepare('DELETE FROM upload_log WHERE id = ?').bind(rowId).run();
      } catch (e2) {}
    }
    return json({ error: e.message || String(e) }, 500);
  }
}

async function rollbackPlaceholder(env, rowId) {
  if (rowId == null) return;
  try {
    await env.DB.prepare('DELETE FROM upload_log WHERE id = ?').bind(rowId).run();
  } catch (e) {
    console.warn('[upload] rollback 失败:', e.message);
  }
}