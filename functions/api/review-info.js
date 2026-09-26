// ==============================================================
// functions/api/review-info.js
// GET /api/review-info?path=drafts/xxx.html
// 返回草稿审核详情
//   · 站长 / 管理员：完整信息 + canReview
//   · 作者本人（非管理员）：只看状态
//   · 其他登录用户：无权限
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

    const isOwner = user.is_owner === true;
    const isAdmin = user.is_admin === true;
    const isModerator = isOwner || isAdmin;
    const isAuthor = review && review.author_id === user.id;

    const status = review ? review.status : null;
    const pending = status === 'pending';

    //  任何管理员 / 站长都能审；但不能审自己的（站长例外）
    var canReview = pending && isModerator && (!isAuthor || isOwner);

    //  站长 / 管理员：完整信息
    if (isModerator) {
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

    //  作者本人（非管理员）：只看状态
    if (isAuthor) {
      return json({
        path: draftPath,
        status: status,
        canReview: false,
        rejectReason: review && status === 'rejected' ? review.reject_reason : null,
        decidedAt: review ? review.decided_at : null,
        type: 'draft'
      });
    }

    //  其他用户
    return json({ forbidden: true, status: null, type: 'draft' });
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