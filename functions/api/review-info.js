// ==============================================================
// functions/api/review-info.js
// GET /api/review-info?path=drafts/xxx.html
// 返回审核详情
//   · 审核员 / 站长：返回完整信息
//   · 作者：只返回状态（用于看自己的提交进度）
//   · 其他登录用户：只返回"无权限"
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const url = new URL(request.url);
  const draftPath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  if (!/^drafts\/[a-z0-9-]+\.html?$/i.test(draftPath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const review = await env.DB.prepare(
      'SELECT * FROM draft_reviews WHERE draft_path = ?'
    ).bind(draftPath).first();

    var reviewerIds = [];
    if (review) {
      try { reviewerIds = JSON.parse(review.reviewer_ids || '[]'); }
      catch (e) { reviewerIds = []; }
    }

    const isOwner = user.is_owner === true;
    const isAdmin = user.is_admin === true;
    const isReviewer = review && reviewerIds.indexOf(user.id) !== -1;
    const isAuthor = review && review.author_id === user.id;

    const status = review ? review.status : null;
    const pending = status === 'pending';

    //  审核员 / 站长：只有 pending 时才能审
    var canReview = pending && (isReviewer || isOwner) && (!isAuthor || isOwner);

    //  ---- 审核员 / 站长：返回完整信息 ----
    if (isOwner || isReviewer) {
      return json({
        path: draftPath,
        title: review ? (await readDraftTitle(env, draftPath)) : draftPath,
        status: status,
        authorId: review ? review.author_id : null,
        canReview: canReview,
        rejectReason: review ? review.reject_reason : null,
        decidedAt: review ? review.decided_at : null,
        type: 'draft'
      });
    }

    //  ---- 作者本人：只返回状态 ----
    if (isAuthor) {
      return json({
        path: draftPath,
        status: status,
        canReview: false,
        rejectReason: review && status === 'rejected' ? review.reject_reason : null,
        decidedAt: review ? review.decided_at : null
      });
    }

    //  ---- 其他用户：什么都不给 ----
    return json({
      path: draftPath,
      status: null,
      canReview: false,
      forbidden: true
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

async function readDraftTitle(env, draftPath) {
  try {
    const { getInstallationToken, getFileRaw } = await import('../_lib/github.js');
    const token = await getInstallationToken(env);
    const raw = await getFileRaw(token, 'drafts.json');
    if (!raw) return draftPath;
    var drafts = JSON.parse(raw);
    var rec = Array.isArray(drafts) ? drafts.find(function (d) { return d.path === draftPath; }) : null;
    return (rec && rec.title) || draftPath;
  } catch (e) {
    return draftPath;
  }
}