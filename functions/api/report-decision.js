// POST /api/report-decision  { id, decision: 'delete'|'ignore' }
// 权限：管理员 / 站长
// 用途：处理一条举报。delete 表示删除评论（含子树），ignore 表示忽略举报

import { json, requireLogin, readJsonBody } from '../_lib/auth.js';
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
    const report = await env.DB.prepare('SELECT * FROM comment_reports WHERE id = ?')
      .bind(id)
      .first();

    if (!report) return json({ error: '举报记录不存在' }, 404);
    if (report.status !== 'pending') {
      return json({ error: '该举报已处理' }, 409);
    }

    const now = Date.now();

    if (decision === 'delete') {
      // 以递归 CTE 取回整棵子树（含自身），与 forum.js 的删除逻辑一致。
      // 原实现仅删一层子评论，三层以上嵌套时孙辈会成为孤儿。
      const commentId = report.comment_id;

      const descRes = await env.DB.prepare(
        'WITH RECURSIVE descendants(id) AS (' +
          '  SELECT id FROM forum_comments WHERE id = ?' +
          '  UNION ALL' +
          '  SELECT c.id FROM forum_comments c' +
          '  INNER JOIN descendants d ON c.parent_id = d.id' +
          ') SELECT id FROM descendants',
      )
        .bind(commentId)
        .all();

      const toDelete = (descRes.results || []).map(function (r) {
        return r.id;
      });

      const statements = [];

      if (toDelete.length) {
        const placeholders = toDelete
          .map(function () {
            return '?';
          })
          .join(',');
        statements.push(
          env.DB.prepare('DELETE FROM forum_likes WHERE comment_id IN (' + placeholders + ')').bind(
            ...toDelete,
          ),
        );
        statements.push(
          env.DB.prepare('DELETE FROM forum_comments WHERE id IN (' + placeholders + ')').bind(
            ...toDelete,
          ),
        );
      }

      // 将涉及该评论的所有待处理举报标记为 deleted。
      // 即便评论已在别处被删除，此处仍需执行，以使举报列表清空。
      statements.push(
        env.DB.prepare(
          'UPDATE comment_reports SET status = ?, handled_by = ?, handled_at = ? WHERE comment_id = ? AND status = ?',
        ).bind('deleted', user.id, now, commentId, 'pending'),
      );

      await env.DB.batch(statements);

      await logAction(env, user, {
        action: 'report_delete',
        targetType: 'comment',
        targetId: commentId,
        details: { reportId: id, deletedCount: toDelete.length },
      });
    } else {
      await env.DB.prepare(
        'UPDATE comment_reports SET status = ?, handled_by = ?, handled_at = ? WHERE id = ?',
      )
        .bind('ignored', user.id, now, id)
        .run();

      await logAction(env, user, {
        action: 'report_ignore',
        targetType: 'comment',
        targetId: report.comment_id,
        details: { reportId: id },
      });
    }

    const resultMsg =
      decision === 'delete' ? '您举报的评论已被删除。' : '您举报的评论经审核后未被处理。';
    context.waitUntil(sendMessage(env, report.reporter_id, resultMsg, null));

    return json({ success: true, decision: decision });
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
