// ==============================================================
// functions/api/review-info.js
// GET /api/review-info?path=drafts/xxx.html
// 返回审核详情（供 review.html 用）
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken, getFileRaw } from '../_lib/github.js';

const DRAFTS_FILE = 'drafts.json';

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

    var canReview = review && review.status === 'pending' && (
      reviewerIds.indexOf(user.id) !== -1 || user.is_owner === true
    );
    if (review && review.author_id === user.id && !user.is_owner) {
      canReview = false;
    }

    // 读草稿标题
    var title = draftPath;
    try {
      const token = await getInstallationToken(env);
      const raw = await getFileRaw(token, DRAFTS_FILE);
      if (raw) {
        var drafts = JSON.parse(raw);
        var rec = Array.isArray(drafts) ? drafts.find(function (d) { return d.path === draftPath; }) : null;
        if (rec && rec.title) title = rec.title;
      }
    } catch (e) {}

    return json({
      path: draftPath,
      title: title,
      status: review ? review.status : null,
      authorId: review ? review.author_id : null,
      canReview: canReview,
      rejectReason: review ? review.reject_reason : null,
      decidedAt: review ? review.decided_at : null
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}