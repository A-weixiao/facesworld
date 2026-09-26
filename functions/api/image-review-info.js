// ==============================================================
// functions/api/image-review-info.js
// GET /api/image-review-info?path=local--files-pending/xxx
// 图片审核详情
//   · 站长 / 管理员：完整信息 + canReview
//   · 上传者本人（非管理员）：只看状态
//   · 其他登录用户：无权限
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const url = new URL(request.url);
  const pendingPath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  if (!/^local--files-pending\/[a-zA-Z0-9_\-\.]+$/.test(pendingPath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const review = await env.DB.prepare(
      'SELECT * FROM file_reviews WHERE pending_path = ?'
    ).bind(pendingPath).first();

    if (!review) {
      return json({ forbidden: true, status: null, type: 'image' });
    }

    const isOwner = user.is_owner === true;
    const isAdmin = user.is_admin === true;
    const isModerator = isOwner || isAdmin;
    const isUploader = review.uploader_id === user.id;

    const pending = review.status === 'pending';
    var canReview = pending && isModerator && (!isUploader || isOwner);

    //  站长 / 管理员：完整信息
    if (isModerator) {
      return json({
        path: pendingPath,
        url: '/' + pendingPath,
        name: review.final_name,
        status: review.status,
        uploaderId: review.uploader_id,
        canReview: canReview,
        rejectReason: review.reject_reason,
        decidedAt: review.decided_at,
        type: 'image'
      });
    }

    //  上传者本人：只看状态
    if (isUploader) {
      return json({
        path: pendingPath,
        name: review.final_name,
        status: review.status,
        canReview: false,
        rejectReason: review.status === 'rejected' ? review.reject_reason : null,
        decidedAt: review.decided_at,
        type: 'image'
      });
    }

    //  其他用户
    return json({ forbidden: true, status: null, type: 'image' });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}