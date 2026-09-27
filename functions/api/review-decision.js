// ==============================================================
// functions/api/review-decision.js
// POST /api/review-decision   body: { path, decision: 'approve'|'reject', reason? }
// 审核员通过或拒绝草稿
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken } from '../_lib/github.js';
import { getDraft } from '../_lib/drafts.js';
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

    //  任何管理员 / 站长都能审（不限被点名的 reviewer）
    var isOwner = user.is_owner === true;
    var isAdmin = user.is_admin === true;
    var isModerator = isOwner || isAdmin;

    if (!isModerator) {
      return json({ error: '只有管理员或站长可以审核' }, 403);
    }

    //  不能审核自己的（站长例外）
    if (review.author_id === user.id && !isOwner) {
      return json({ error: '不能审核自己的草稿' }, 403);
    }

    // 从 D1 读草稿标题（去掉"（编辑副本）"后缀）
    var draftTitle = draftPath;
    try {
      const rec = await getDraft(env, draftPath);
      if (rec && rec.title) {
        draftTitle = String(rec.title).replace(/（编辑副本）\s*$/, '');
        if (!draftTitle) draftTitle = rec.title;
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
        var approvedMsg;
        if (result.overwrite) {
          approvedMsg = '您的作品《' + draftTitle + '》已更新。';
        } else {
          approvedMsg = '您的作品《' + draftTitle + '》已通过审核。';
        }
        await sendMessage(env, review.author_id, approvedMsg, null);

        return json({
          success: true,
          decision: 'approve',
          path: result.path,
          overwrite: result.overwrite || false
        });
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