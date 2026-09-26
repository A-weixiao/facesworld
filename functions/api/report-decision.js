// ==============================================================
// functions/api/report-decision.js
// POST /api/report-decision
//   { id, decision: 'delete'|'ignore' }
// 审核员处理举报
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { sendMessage } from '../_lib/messages.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);
  if (!user.is_owner && !user.is_admin) {
    return json({ error: '只有管理员或站长可以处理' }, 403);
  }

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const id = String(body.id || '').trim();
  const decision = String(body.decision || '').trim();

  if (!/^r-[a-zA-Z0-9\-]+$/.test(id)) {
    return json({ error: 'ID 不合法' }, 400);
  }
  if (decision !== 'delete' && decision !== 'ignore') {
    return json({ error: 'decision 必须是 delete 或 ignore' }, 400);
  }

  try {
    const report = await env.DB.prepare(
      'SELECT * FROM comment_reports WHERE id = ?'
    ).bind(id).first();

    if (!report) return json({ error: '举报记录不存在' }, 404);
    if (report.status !== 'pending') {
      return json({ error: '该举报已处理' }, 409);
    }

    const now = Date.now();

    if (decision === 'delete') {
      //  删除评论（级联子评论 + 点赞）
      var commentId = report.comment_id;
      await env.DB.batch([
        env.DB.prepare(
          'DELETE FROM forum_likes WHERE comment_id IN (' +
          '  SELECT id FROM forum_comments WHERE id = ? OR parent_id = ?' +
          ')'
        ).bind(commentId, commentId),
        env.DB.prepare('DELETE FROM forum_comments WHERE parent_id = ?').bind(commentId),
        env.DB.prepare('DELETE FROM forum_comments WHERE id = ?').bind(commentId),
        //  顺便把涉及这条评论的所有举报都标为 handled
        env.DB.prepare(
          'UPDATE comment_reports SET status = ?, handled_by = ?, handled_at = ? WHERE comment_id = ? AND status = ?'
        ).bind('deleted', user.id, now, commentId, 'pending')
      ]);
    } else {
      await env.DB.prepare(
        'UPDATE comment_reports SET status = ?, handled_by = ?, handled_at = ? WHERE id = ?'
      ).bind('ignored', user.id, now, id).run();
    }

    //  通知举报人
    var resultMsg = decision === 'delete'
      ? '您举报的评论已被删除。'
      : '您举报的评论经审核后未被处理。';
    await sendMessage(env, report.reporter_id, resultMsg, null);

    return json({ success: true, decision: decision });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}