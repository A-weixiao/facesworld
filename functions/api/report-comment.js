// ==============================================================
// functions/api/report-comment.js
// POST /api/report-comment   body: { path, commentId, reason, note? }
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { sendMessage } from '../_lib/messages.js';

const VALID_REASONS = ['垃圾广告', '骚扰辱骂', '违法违规', '色情低俗', '其他'];
const MAX_NOTE = 500;

function genId() {
  return 'r-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const rawPath = String(body.path || '').trim().replace(/^\//, '');
  const commentId = String(body.commentId || '').trim();
  const reason = String(body.reason || '').trim();
  const note = String(body.note || '').trim().slice(0, MAX_NOTE);

  if (!/^[a-zA-Z0-9_\-\.]+\.html?$/.test(rawPath)) {
    return json({ error: '路径不合法' }, 400);
  }
  if (!commentId) return json({ error: '缺少评论 ID' }, 400);
  if (VALID_REASONS.indexOf(reason) === -1) {
    return json({ error: '举报原因不合法' }, 400);
  }

  const fullPath = '/' + rawPath;

  try {
    // 查评论
    const comment = await env.DB.prepare(
      'SELECT id, author_id, author, content FROM forum_comments WHERE id = ? AND path = ?'
    ).bind(commentId, fullPath).first();

    if (!comment) return json({ error: '评论不存在' }, 404);
    if (comment.author_id === user.id) {
      return json({ error: '不能举报自己的评论' }, 400);
    }

    // 查是否已举报
    const existing = await env.DB.prepare(
      'SELECT id FROM comment_reports WHERE reporter_id = ? AND comment_id = ?'
    ).bind(user.id, commentId).first();
    if (existing) {
      return json({ error: '你已经举报过这条评论' }, 409);
    }

    var reportId = genId();
    var now = Date.now();

    await env.DB.prepare(
      'INSERT INTO comment_reports ' +
      '(id, comment_id, comment_path, reporter_id, reporter_name, reason, note, status, created_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(
      reportId, commentId, fullPath,
      user.id, user.username,
      reason, note || null,
      'pending', now
    ).run();

    //  通知最近活跃的 2 个管理员（不含站长、不含举报人自己、不含被举报者）
    var reviewerIds = [];
    try {
      const adminRows = await env.DB.prepare(
        'SELECT id FROM users ' +
        'WHERE is_admin = 1 AND id != ? AND id != ? ' +
        'ORDER BY last_active_at DESC LIMIT 2'
      ).bind(user.id, comment.author_id).all();
      reviewerIds = (adminRows.results || []).map(function (r) { return r.id; });
    } catch (e) {}

    var origin = new URL(request.url).origin;
    var reviewUrl = origin + '/review#report=' + encodeURIComponent(reportId);
    var msg = '有人举报了一条评论：' + reason + '\n' +
              '举报人：' + user.username + '\n' +
              '评论作者：' + (comment.author || '未知') + '\n' +
              '审核链接：' + reviewUrl;

    for (var i = 0; i < reviewerIds.length; i++) {
      await sendMessage(env, reviewerIds[i], msg, null);
    }

    return json({ success: true, reportId: reportId, reviewers: reviewerIds.length });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}