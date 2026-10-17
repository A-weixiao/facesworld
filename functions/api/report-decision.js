// POST /api/report-decision  { id, decision: 'delete'|'ignore' }
// 审核员处理举报

import {
  json, requireLogin, readJsonBody
} from '../_lib/auth.js';
import { sendMessage } from '../_lib/messages.js';
import { logAction } from '../_lib/admin-log.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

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
      // 级联删除整棵子树 —— 用递归 CTE 拿到所有后代 ID（含自身）。
      // 与 forum.js 的删除逻辑保持一致；原实现只删一层子评论，
      // 三层以上嵌套时孙辈会变孤儿。
      const commentId = report.comment_id;

      const descRes = await env.DB.prepare(
        'WITH RECURSIVE descendants(id) AS (' +
        '  SELECT id FROM forum_comments WHERE id = ?' +
        '  UNION ALL' +
        '  SELECT c.id FROM forum_comments c' +
        '  INNER JOIN descendants d ON c.parent_id = d.id' +
        ') SELECT id FROM descendants'
      ).bind(commentId).all();

      const toDelete = (descRes.results || []).map(function(r) { return r.id; });

      const statements = [];

      if (toDelete.length) {
        const placeholders = toDelete.map(function() { return '?'; }).join(',');
        statements.push(
          env.DB.prepare(
            'DELETE FROM forum_likes WHERE comment_id IN (' + placeholders + ')'
          ).bind(...toDelete)
        );
        statements.push(
          env.DB.prepare(
            'DELETE FROM forum_comments WHERE id IN (' + placeholders + ')'
          ).bind(...toDelete)
        );
      }

      // 顺便把涉及这条评论的所有举报都标为 deleted
      // （即使评论已被别处删干净，这条也要执行，让举报列表清空）
      statements.push(
        env.DB.prepare(
          'UPDATE comment_reports SET status = ?, handled_by = ?, handled_at = ? WHERE comment_id = ? AND status = ?'
        ).bind('deleted', user.id, now, commentId, 'pending')
      );

      await env.DB.batch(statements);

      await logAction(env, user, {
        action: 'report_delete',
        targetType: 'comment',
        targetId: commentId,
        details: { reportId: id, deletedCount: toDelete.length }
      });
    } else {
      await env.DB.prepare(
        'UPDATE comment_reports SET status = ?, handled_by = ?, handled_at = ? WHERE id = ?'
      ).bind('ignored', user.id, now, id).run();

      await logAction(env, user, {
        action: 'report_ignore',
        targetType: 'comment',
        targetId: report.comment_id,
        details: { reportId: id }
      });
    }

    const resultMsg = decision === 'delete'
      ? '您举报的评论已被删除。'
      : '您举报的评论经审核后未被处理。';
    context.waitUntil(sendMessage(env, report.reporter_id, resultMsg, null));

    return json({ success: true, decision: decision });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}