// POST /api/review-decision
//   { type: 'draft'|'file', path, decision: 'approve'|'reject', reason? }
// 权限：管理员 / 站长
// 用途：通过或拒绝草稿审核与图片审核

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken,
  getFileMeta,
  getFileBinary,
  putBinaryFile,
  deleteFile,
} from '../_lib/github.js';
import { getDraft } from '../_lib/drafts.js';
import { publishDraft } from '../_lib/publish-draft.js';
import { sendMessage } from '../_lib/messages.js';
import { logAction } from '../_lib/admin-log.js';
import { logError } from '../_lib/error-log.js';

const MAX_REASON = 500;

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: '请求格式错误' }, 400);
  }

  const type = String(body.type || 'draft').trim();
  const decision = String(body.decision || '').trim();
  const reason = String(body.reason || '')
    .trim()
    .slice(0, MAX_REASON);

  if (type !== 'draft' && type !== 'file') {
    return json({ error: 'type 必须是 draft 或 file' }, 400);
  }
  if (decision !== 'approve' && decision !== 'reject') {
    return json({ error: 'decision 必须是 approve 或 reject' }, 400);
  }

  // 草稿 path 形如 drafts/xxx.html，图片 path 形如
  // local--files-pending/xxx
  const rawPath = String(body.path || body.pendingPath || '')
    .trim()
    .replace(/^\//, '');

  if (type === 'draft') {
    if (!rawPath || !/^drafts\/(?:theme_)?[a-z0-9_\-]+(?:\.css)?\.html$/i.test(rawPath)) {
      return json({ error: '草稿路径不合法' }, 400);
    }
    return handleDraftDecision(context, user, rawPath, decision, reason);
  }

  if (!/^local--files-pending\/[^/]+$/.test(rawPath)) {
    return json({ error: '图片路径不合法' }, 400);
  }
  return handleFileDecision(context, user, rawPath, decision, reason);
}

async function handleDraftDecision(context, user, draftPath, decision, reason) {
  const { env } = context;

  try {
    const review = await env.DB.prepare('SELECT * FROM draft_reviews WHERE draft_path = ?')
      .bind(draftPath)
      .first();

    if (!review) return json({ error: '找不到审核记录' }, 404);
    if (review.status !== 'pending') {
      return json({ error: '该草稿已被审核（状态：' + review.status + '）' }, 409);
    }

    const isOwner = user.is_owner === true;
    const isAdmin = user.is_admin === true;
    if (!isOwner && !isAdmin) {
      return json({ error: '只有管理员或站长可以审核' }, 403);
    }
    // 不能审核自己的草稿，站长例外
    if (review.author_id === user.id && !isOwner) {
      return json({ error: '不能审核自己的草稿' }, 403);
    }

    // 标题去掉"（编辑副本）"后缀，供通知与日志展示
    let draftTitle = draftPath;
    try {
      const rec = await getDraft(env, draftPath);
      if (rec && rec.title) {
        draftTitle = String(rec.title).replace(/（编辑副本）\s*$/, '');
        if (!draftTitle) draftTitle = rec.title;
      }
    } catch (e) {}

    const now = Date.now();

    if (decision === 'reject') {
      await env.DB.prepare(
        'UPDATE draft_reviews SET status = ?, decided_by = ?, decided_at = ?, reject_reason = ? WHERE draft_path = ?',
      )
        .bind('rejected', user.id, now, reason || null, draftPath)
        .run();

      await logAction(env, user, {
        action: 'review_reject',
        targetType: 'draft',
        targetId: draftPath,
        targetName: draftTitle,
        details: { reason: reason || '' },
      });

      let msg = '您的作品《' + draftTitle + '》未通过审核。';
      if (reason) msg += '\n\n原因：' + reason;
      context.waitUntil(sendMessage(env, review.author_id, msg, null));

      return json({ success: true, decision: 'reject' });
    }

    // approve：调用 publishDraft 完成发布
    const token = await getInstallationToken(env);

    const authorRow = await env.DB.prepare('SELECT id, username FROM users WHERE id = ?')
      .bind(review.author_id)
      .first();
    if (!authorRow) return json({ error: '草稿作者不存在' }, 404);

    const authorUser = { id: authorRow.id, username: authorRow.username };

    try {
      const result = await publishDraft(env, token, draftPath, authorUser, context);

      await env.DB.prepare(
        'UPDATE draft_reviews SET status = ?, decided_by = ?, decided_at = ? WHERE draft_path = ?',
      )
        .bind('approved', user.id, now, draftPath)
        .run();

      await logAction(env, user, {
        action: 'review_approve',
        targetType: 'draft',
        targetId: draftPath,
        targetName: draftTitle,
        details: { path: result.path || '' },
      });

      const approvedMsg = result.overwrite
        ? '您的作品《' + draftTitle + '》已更新。'
        : '您的作品《' + draftTitle + '》已通过审核。';
      context.waitUntil(sendMessage(env, review.author_id, approvedMsg, null));

      return json({
        success: true,
        decision: 'approve',
        path: result.path,
        overwrite: result.overwrite || false,
      });
    } catch (err) {
      // 发布失败时，审核记录回滚至 pending，允许再次审核
      await env.DB.prepare(
        'UPDATE draft_reviews SET status = ?, decided_by = NULL, decided_at = NULL WHERE draft_path = ?',
      )
        .bind('pending', draftPath)
        .run();

      await logError(env, err._source || 'review.publishDraft', err, {
        draftPath: draftPath,
        reviewerId: user.id,
      });

      return json({ error: '提交失败：' + err.message }, 500);
    }
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

async function handleFileDecision(context, user, pendingPath, decision, reason) {
  const { env, request } = context;

  try {
    const review = await env.DB.prepare('SELECT * FROM file_reviews WHERE pending_path = ?')
      .bind(pendingPath)
      .first();

    if (!review) return json({ error: '找不到审核记录' }, 404);
    if (review.status !== 'pending') {
      return json({ error: '该图片已被审核' }, 409);
    }

    const isOwner = user.is_owner === true;
    const isAdmin = user.is_admin === true;
    if (!isOwner && !isAdmin) {
      return json({ error: '只有管理员或站长可以审核' }, 403);
    }
    if (review.uploader_id === user.id && !isOwner) {
      return json({ error: '不能审核自己上传的图片' }, 403);
    }

    const token = await getInstallationToken(env);
    const now = Date.now();

    if (decision === 'reject') {
      // 拒绝时删除待审文件
      try {
        const pm = await getFileMeta(token, pendingPath);
        if (pm) await deleteFile(token, pendingPath, 'Reject: ' + pendingPath, pm.sha);
      } catch (e) {}

      await env.DB.prepare(
        'UPDATE file_reviews SET status = ?, decided_by = ?, decided_at = ?, reject_reason = ? WHERE pending_path = ?',
      )
        .bind('rejected', user.id, now, reason || null, pendingPath)
        .run();

      await logAction(env, user, {
        action: 'review_reject',
        targetType: 'file',
        targetId: pendingPath,
        targetName: review.final_name,
        details: { reason: reason || '' },
      });

      let msg = '您上传的图片「' + review.final_name + '」未通过审核。';
      if (reason) msg += '\n\n原因：' + reason;
      context.waitUntil(sendMessage(env, review.uploader_id, msg, null));

      return json({ success: true, decision: 'reject' });
    }

    // approve
    const finalPath = 'local--files/' + review.final_name;

    const existing = await getFileMeta(token, finalPath);
    if (existing) {
      return json({ error: '正式目录已有同名文件，无法通过' }, 409);
    }

    const meta = await getFileMeta(token, pendingPath);
    if (!meta) {
      return json({ error: '无法读取待审核文件（文件不存在）' }, 404);
    }

    // GitHub Contents API 对于大于 1MB 的文件，meta.content 会为空。
    // 因此需要判断：如果有 content 直接用；如果没有（大文件），则通过 raw API 读取二进制。
    let b64 = '';
    if (meta.content && meta.encoding === 'base64') {
      b64 = meta.content.replace(/\n/g, '');
    } else {
      try {
        b64 = await getFileBinary(token, pendingPath);
      } catch (e) {
        return json({ error: '读取大文件失败：' + e.message }, 500);
      }
    }

    if (!b64) {
      return json({ error: '待审核文件内容为空，无法通过' }, 500);
    }

    await putBinaryFile(
      token,
      finalPath,
      b64,
      'Approve file: ' + review.final_name + ' (by ' + user.username + ')',
    );

    // 记录文件归属，供"我的图片"、图片举报、批量清理等功能使用
    try {
      await env.DB.prepare(
        'INSERT OR REPLACE INTO local_files ' +
          '(name, uploader_id, uploader_name, approved_at, approved_by, license_meta) ' +
          'VALUES (?, ?, ?, ?, ?, ?)',
      )
        .bind(
          review.final_name,
          review.uploader_id,
          review.uploader_name,
          now,
          user.id,
          review.license_meta || '',
        )
        .run();
    } catch (e) {
      console.warn('[review-decision] 写 local_files 失败:', e.message);
    }

    try {
      const pm = await getFileMeta(token, pendingPath);
      if (pm) await deleteFile(token, pendingPath, 'Remove pending: ' + pendingPath, pm.sha);
    } catch (e) {}

    await env.DB.prepare(
      'UPDATE file_reviews SET status = ?, decided_by = ?, decided_at = ? WHERE pending_path = ?',
    )
      .bind('approved', user.id, now, pendingPath)
      .run();

    await logAction(env, user, {
      action: 'review_approve',
      targetType: 'file',
      targetId: pendingPath,
      targetName: review.final_name,
    });

    // 清除当前边缘节点的图片列表缓存。
    // 仅清当前节点，其他节点待 15 秒 TTL 过期后刷新。
    try {
      const cache = caches.default;
      const origin = new URL(request.url).origin;
      const cacheKey = new Request(origin + '/api/local--files', { method: 'GET' });
      await cache.delete(cacheKey);
    } catch (e) {
      console.warn('[review-decision] 清缓存失败:', e.message);
    }

    context.waitUntil(
      sendMessage(
        env,
        review.uploader_id,
        '您上传的图片「' + review.final_name + '」已通过审核。',
        null,
      ),
    );

    return json({ success: true, decision: 'approve', name: review.final_name });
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
