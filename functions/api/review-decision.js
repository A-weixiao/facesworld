// ==============================================================
// functions/api/review-decision.js
// POST /api/review-decision   body: { path, decision: 'approve'|'reject', reason? }
// 审核员通过或拒绝草稿
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken, getFileRaw } from '../_lib/github.js';
import { publishDraft } from '../_lib/publish-draft.js';
import { sendMessage } from '../_lib/messages.js';

const DRAFTS_FILE = 'drafts.json';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const draftPath = (body.path || '').trim();
  const decision = String(body.decision || '').trim();
  const reason = String(body.reason || '').trim().slice(0, 500);

  if (!draftPath || !/^drafts\/[a-z0-9-]+\.html$/.test(draftPath)) {
    return json({ error: '草稿路径不合法' }, 400);
  }
  if (decision !== 'approve' && decision !== 'reject') {
    return json({ error: 'decision 必须是 approve 或 reject' }, 400);
  }

  try {
    // 读审核记录
    const review = await env.DB.prepare(
      'SELECT * FROM draft_reviews WHERE draft_path = ?'
    ).bind(draftPath).first();

    if (!review) return json({ error: '找不到审核记录' }, 404);
    if (review.status !== 'pending') {
      return json({ error: '该草稿已被审核（状态：' + review.status + '）' }, 409);
    }

    // 校验审核员身份
    var reviewerIds = [];
    try { reviewerIds = JSON.parse(review.reviewer_ids || '[]'); }
    catch (e) { reviewerIds = []; }

    var isReviewer = reviewerIds.indexOf(user.id) !== -1;
    var isOwner = user.is_owner === true;

    if (!isReviewer && !isOwner) {
      return json({ error: '你没有权限审核草稿' }, 403);
    }

    // 不能审核自己的
    if (review.author_id === user.id && !isOwner) {
      return json({ error: '不能审核自己的草稿' }, 403);
    }

    // 读草稿标题（用于消息）
    var draftTitle = draftPath;
    try {
      const token = await getInstallationToken(env);
      const draftsRaw = await getFileRaw(token, DRAFTS_FILE);
      if (draftsRaw) {
        var drafts = JSON.parse(draftsRaw);
        var rec = Array.isArray(drafts) ? drafts.find(function (d) { return d.path === draftPath; }) : null;
        if (rec && rec.title) draftTitle = rec.title;
      }
    } catch (e) {}

    const now = Date.now();

    if (decision === 'approve') {
      // 走发布流程
      const token = await getInstallationToken(env);

      // 找一个"用户对象"给 publishDraft（用于记录 / 消息）
      const authorRow = await env.DB.prepare(
        'SELECT id, username FROM users WHERE id = ?'
      ).bind(review.author_id).first();

      if (!authorRow) {
        return json({ error: '草稿作者不存在' }, 404);
      }

      const authorUser = { id: authorRow.id, username: authorRow.username };

      try {
        const result = await publishDraft(env, token, draftPath, authorUser, context);

        // 更新审核记录
        await env.DB.prepare(
          'UPDATE draft_reviews SET status = ?, decided_by = ?, decided_at = ? WHERE draft_path = ?'
        ).bind('approved', user.id, now, draftPath).run();

        // 给作者发消息
        await sendMessage(env, review.author_id,
          '您的作品《' + draftTitle + '》已通过审核。',
          null
        );

        return json({ success: true, decision: 'approve', path: result.path });
      } catch (err) {
        // 提交失败：把审核记录回滚为 pending
        await env.DB.prepare(
          'UPDATE draft_reviews SET status = ?, decided_by = NULL, decided_at = NULL WHERE draft_path = ?'
        ).bind('pending', draftPath).run();
        return json({ error: '提交失败：' + err.message }, 500);
      }
    } else {
      // 拒绝
      await env.DB.prepare(
        'UPDATE draft_reviews SET status = ?, decided_by = ?, decided_at = ?, reject_reason = ? WHERE draft_path = ?'
      ).bind('rejected', user.id, now, reason || null, draftPath).run();

      var msg = '您的作品《' + draftTitle + '》未通过审核。';
      if (reason) msg += '\n\n原因：' + reason;

      await sendMessage(env, review.author_id, msg, null);

      return json({ success: true, decision: 'reject' });
    }
  } catch (err) {
    return json({ error: err.message || String(err) }, 500);
  }
}