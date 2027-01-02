// POST /api/forum/upload-image  { image: 'data:image/png;base64,...' }
// 权限：登录用户
// 用途：上传评论图片至 GitHub，返回可访问 URL
//
// 限流：10 分钟内最多 10 张；24 小时内最多 100 张。
//
// 并发处理：先 INSERT 占位行，将频率检查置于插入之后。并发请求都会
// 经过 COUNT 检查，因 D1 写操作串行执行而不会突破限制。

import { getUserFromRequest } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { getInstallationToken, putBinaryFile, getFileMeta, deleteFile } from '../../_lib/github.js';

const MAX_BYTES = 2 * 1024 * 1024;
const ALLOWED = { png: 'png', jpeg: 'jpg', jpg: 'jpg', gif: 'gif', webp: 'webp' };

const RATE_SHORT_WINDOW_MS = 10 * 60 * 1000;
const RATE_SHORT_MAX = 10;
const RATE_LONG_WINDOW_MS = 24 * 60 * 60 * 1000;
const RATE_LONG_MAX = 100;

export async function onRequest(context) {
  const { request, env } = context;

  // 2MB 图片的 base64 约 2.7MB，预留余量
  const cl = request.headers.get('content-length');
  if (cl && parseInt(cl, 10) > 3 * 1024 * 1024) {
    return json({ error: '请求过大（超过 3MB）' }, 413);
  }

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const now = Date.now();

  let rowId = null;
  try {
    const ins = await env.DB.prepare('INSERT INTO upload_log (user_id, created_at) VALUES (?, ?)')
      .bind(user.id, now)
      .run();
    rowId = ins.meta && ins.meta.last_row_id;
  } catch (e) {
    console.warn('[upload] insert placeholder failed:', e.message);
    return json({ error: '服务暂时不可用，请稍后再试' }, 500);
  }

  // 频率检查（含刚插入的占位行）
  try {
    const shortCount = await env.DB.prepare(
      'SELECT COUNT(*) as c FROM upload_log WHERE user_id = ? AND created_at > ?',
    )
      .bind(user.id, now - RATE_SHORT_WINDOW_MS)
      .first();
    if (shortCount && shortCount.c > RATE_SHORT_MAX) {
      await rollbackPlaceholder(env, rowId);
      return json(
        { error: '上传过快，请稍后再试（10 分钟内最多 ' + RATE_SHORT_MAX + ' 张）' },
        429,
      );
    }

    const longCount = await env.DB.prepare(
      'SELECT COUNT(*) as c FROM upload_log WHERE user_id = ? AND created_at > ?',
    )
      .bind(user.id, now - RATE_LONG_WINDOW_MS)
      .first();
    if (longCount && longCount.c > RATE_LONG_MAX) {
      await rollbackPlaceholder(env, rowId);
      return json({ error: '今日上传已达上限（' + RATE_LONG_MAX + ' 张）' }, 429);
    }
  } catch (e) {
    console.warn('[upload] rate check failed:', e.message);
    await rollbackPlaceholder(env, rowId);
    return json({ error: '服务暂时不可用，请稍后再试' }, 500);
  }

  let body;
  try {
    body = await request.json();
  } catch (e) {
    // 请求体解析失败也必须回收占位行，否则这次失败的上传会白占一个配额。
    await rollbackPlaceholder(env, rowId);
    return json({ error: '请求格式错误' }, 400);
  }

  const dataUrl = String(body.image || '');
  const m = dataUrl.match(/^data:image\/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) {
    await rollbackPlaceholder(env, rowId);
    return json({ error: '图片格式不支持' }, 400);
  }

  const ext = ALLOWED[m[1]];
  const base64 = m[2];
  const approxBytes = Math.floor((base64.length * 3) / 4);
  if (approxBytes > MAX_BYTES) {
    await rollbackPlaceholder(env, rowId);
    return json(
      { error: '图片不能超过 2MB（当前约 ' + Math.round(approxBytes / 1024) + 'KB）' },
      400,
    );
  }

  const rnd = crypto.randomUUID().replace(/-/g, ''); // 128 位熵
  const filePath = 'forum-images/' + rnd + '.' + ext;

  try {
    const token = await getInstallationToken(env);
    await putBinaryFile(token, filePath, base64, 'Forum image by ' + user.username);

    if (rowId != null) {
      try {
        await env.DB.prepare('UPDATE upload_log SET path = ? WHERE id = ?')
          .bind(filePath, rowId)
          .run();
      } catch (e) {
        // 更新失败时回滚：删除已上传的文件与占位行，避免产生永久孤图。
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
    // 上传失败时删除占位行，不占用用户配额
    if (rowId != null) {
      try {
        await env.DB.prepare('DELETE FROM upload_log WHERE id = ?').bind(rowId).run();
      } catch (e2) {}
    }
    return json({ error: safeErrorText(e) }, 500);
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

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
