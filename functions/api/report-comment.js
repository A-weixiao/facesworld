// POST /api/report-comment  { path, commentId, reason, note? }
// 权限：登录用户
// 用途：举报一条评论，并通知最近活跃的两位审核者

import { json, requireLogin, readJsonBody } from '../_lib/auth.js';
import { sendMessage } from '../_lib/messages.js';

const VALID_REASONS = ['垃圾广告', '骚扰辱骂', '违法违规', '色情低俗', '其他'];
const MAX_NOTE = 500;

function genId() {
  return 'r-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const rawPath = String(body.path || '')
    .trim()
    .replace(/^\//, '');
  const commentId = String(body.commentId || '').trim();
  const reason = String(body.reason || '').trim();
  const note = String(body.note || '')
    .trim()
    .slice(0, MAX_NOTE);

  if (!/^[a-z0-9_\-]+\.html?$/.test(rawPath)) {
    return json({ error: '路径不合法' }, 400);
  }
  if (!commentId) return json({ error: '缺少评论 ID' }, 400);
  if (VALID_REASONS.indexOf(reason) === -1) {
    return json({ error: '举报原因不合法' }, 400);
  }

  const fullPath = '/' + rawPath;

  try {
    const comment = await env.DB.prepare(
      'SELECT id, author_id, author, content FROM forum_comments WHERE id = ? AND path = ?',
    )
      .bind(commentId, fullPath)
      .first();

    if (!comment) return json({ error: '评论不存在' }, 404);
    if (comment.author_id === user.id) {
      return json({ error: '不能举报自己的评论' }, 400);
    }

    // 同一用户对同一条评论仅可举报一次
    const existing = await env.DB.prepare(
      'SELECT id FROM comment_reports WHERE reporter_id = ? AND comment_id = ?',
    )
      .bind(user.id, commentId)
      .first();
    if (existing) {
      return json({ error: '你已经举报过这条评论' }, 409);
    }

    const reportId = genId();
    const now = Date.now();

    // comment_author_id 与 comment_author_name 为举报时的作者快照。
    // 即便评论后续被删除，举报记录仍可展示当时的作者信息。
    await env.DB.prepare(
      'INSERT INTO comment_reports ' +
        '(id, comment_id, comment_path, reporter_id, reporter_name, reason, note, status, created_at, comment_author_id, comment_author_name) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(
        reportId,
        commentId,
        fullPath,
        user.id,
        user.username,
        reason,
        note || null,
        'pending',
        now,
        comment.author_id != null ? comment.author_id : null,
        comment.author || null,
      )
      .run();

    // 通知最近活跃的两位审核者（管理员或站长）。
    // 排除举报人自己与被告者。
    let reviewerIds = [];
    try {
      const adminRows = await env.DB.prepare(
        'SELECT id FROM users ' +
          'WHERE (is_admin = 1 OR is_owner = 1) AND id != ? AND id != ? ' +
          'ORDER BY last_active_at DESC LIMIT 2',
      )
        .bind(user.id, comment.author_id)
        .all();
      reviewerIds = (adminRows.results || []).map(function (r) {
        return r.id;
      });
    } catch (e) {}

    const origin = new URL(request.url).origin;
    const reviewUrl = origin + '/review#report=' + encodeURIComponent(reportId);
    const msg =
      '有人举报了一条评论：' +
      reason +
      '\n' +
      '举报人：' +
      user.username +
      '\n' +
      '评论作者：' +
      (comment.author || '未知') +
      '\n' +
      '审核链接：' +
      reviewUrl;

    for (let i = 0; i < reviewerIds.length; i++) {
      context.waitUntil(sendMessage(env, reviewerIds[i], msg, null));
    }

    return json({ success: true, reportId: reportId, reviewers: reviewerIds.length });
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
