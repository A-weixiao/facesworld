// ==============================================================
// functions/api/file-review-decision.js
// POST /api/file-review-decision
//   { pendingPath, decision: 'approve'|'reject', reason? }
// 审核员通过/拒绝上传的图片
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, getFileMeta, putBinaryFile, deleteFile
} from '../_lib/github.js';
import { sendMessage } from '../_lib/messages.js';

function b64Encode(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const pendingPath = String(body.pendingPath || '').trim();
  const decision = String(body.decision || '').trim();
  const reason = String(body.reason || '').trim().slice(0, 500);

  if (!pendingPath || !/^local--files-pending\/[a-zA-Z0-9_\-\.]+$/.test(pendingPath)) {
    return json({ error: '路径不合法' }, 400);
  }
  if (decision !== 'approve' && decision !== 'reject') {
    return json({ error: 'decision 必须是 approve 或 reject' }, 400);
  }

  try {
    const review = await env.DB.prepare(
      'SELECT * FROM file_reviews WHERE pending_path = ?'
    ).bind(pendingPath).first();

    if (!review) return json({ error: '找不到审核记录' }, 404);
    if (review.status !== 'pending') {
      return json({ error: '该图片已被审核' }, 409);
    }

    var reviewerIds = [];
    try { reviewerIds = JSON.parse(review.reviewer_ids || '[]'); } catch (e) {}

    var isReviewer = reviewerIds.indexOf(user.id) !== -1;
    var isOwner = user.is_owner === true;
    if (!isReviewer && !isOwner) {
      return json({ error: '你没有权限审核这张图片' }, 403);
    }
    if (review.uploader_id === user.id && !isOwner) {
      return json({ error: '不能审核自己上传的图片' }, 403);
    }

    const token = await getInstallationToken(env);
    const now = Date.now();

    if (decision === 'approve') {
      var finalPath = 'local--files/' + review.final_name;

      //  再次检查冲突
      const existing = await getFileMeta(token, finalPath);
      if (existing) {
        return json({ error: '正式目录已有同名文件，无法通过' }, 409);
      }

      //  读 pending 内容 → 写到正式目录
      var b64 = await getFileBinary(token, pendingPath);
      if (!b64) return json({ error: '待审核文件已丢失' }, 404);

      await putBinaryFile(
        token,
        finalPath,
        b64,
        'Approve file: ' + review.final_name + ' (by ' + user.username + ')'
      );

      //  raw 是二进制被当文本处理——改用 base64 直接搬运
      //  用 fetch 拿 raw 二进制：直接用 GitHub Contents API 的 base64 字段
      const meta = await getFileMeta(token, pendingPath);
      if (!meta || !meta.content) {
        return json({ error: '无法读取待审核文件' }, 500);
      }
      //  GitHub 返回的 content 是 base64（可能有换行）
      var b64 = meta.content.replace(/\n/g, '');

      await putBinaryFile(
        token,
        finalPath,
        b64,
        'Approve file: ' + review.final_name + ' (by ' + user.username + ')'
      );

      //  删 pending
      try {
        const pm = await getFileMeta(token, pendingPath);
        if (pm) await deleteFile(token, pendingPath, 'Remove pending: ' + pendingPath, pm.sha);
      } catch (e) {}

      //  更新记录
      await env.DB.prepare(
        'UPDATE file_reviews SET status = ?, decided_by = ?, decided_at = ? WHERE pending_path = ?'
      ).bind('approved', user.id, now, pendingPath).run();

      await sendMessage(env, review.uploader_id,
        '您上传的图片「' + review.final_name + '」已通过审核。',
        null
      );

      return json({ success: true, decision: 'approve', name: review.final_name });
    } else {
      //  拒绝：删除 pending
      try {
        const pm = await getFileMeta(token, pendingPath);
        if (pm) await deleteFile(token, pendingPath, 'Reject: ' + pendingPath, pm.sha);
      } catch (e) {}

      await env.DB.prepare(
        'UPDATE file_reviews SET status = ?, decided_by = ?, decided_at = ?, reject_reason = ? WHERE pending_path = ?'
      ).bind('rejected', user.id, now, reason || null, pendingPath).run();

      var msg = '您上传的图片「' + review.final_name + '」未通过审核。';
      if (reason) msg += '\n\n原因：' + reason;
      await sendMessage(env, review.uploader_id, msg, null);

      return json({ success: true, decision: 'reject' });
    }
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}