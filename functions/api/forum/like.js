// POST   /api/forum/like  { path, id }   点赞
// DELETE /api/forum/like  { path, id }   取消点赞
// 权限：登录用户
//
// 点赞计数以 forum_likes 表为准。每次操作后重新计算 like_count 并
// 写回 forum_comments，保证幂等。

import { requireLogin } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { sendMessage } from '../../_lib/messages.js';

function normalizePath(p) {
  return String(p || '')
    .trim()
    .replace(/^\//, '');
}
function isValidPath(p) {
  return /^[a-z0-9_\-]+\.html?$/.test(p);
}

async function checkComment(env, fullPath, id) {
  return await env.DB.prepare(
    'SELECT id, author_id, author, content FROM forum_comments WHERE id = ? AND path = ?',
  )
    .bind(id, fullPath)
    .first();
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;
  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const path = normalizePath(body.path || '');
  const id = String(body.id || '').trim();
  if (!isValidPath(path)) return json({ error: '路径不合法' }, 400);
  if (!id) return json({ error: '缺少评论 ID' }, 400);

  const fullPath = '/' + path;

  try {
    const comment = await checkComment(env, fullPath, id);
    if (!comment) return json({ error: '评论不存在' }, 404);

    // 插入、重算、读回三步合并为 batch
    const batchResults = await env.DB.batch([
      env.DB.prepare(
        'INSERT OR IGNORE INTO forum_likes (comment_id, user_id, created_at) VALUES (?, ?, ?)',
      ).bind(id, user.id, Date.now()),

      // 幂等：以 forum_likes 的实际条数重算 like_count
      env.DB.prepare(
        'UPDATE forum_comments SET like_count = (' +
          '  SELECT COUNT(*) FROM forum_likes WHERE comment_id = ?' +
          ') WHERE id = ?',
      ).bind(id, id),

      env.DB.prepare('SELECT like_count FROM forum_comments WHERE id = ?').bind(id),
    ]);

    const row = batchResults[2] && batchResults[2].results && batchResults[2].results[0];
    const likeCount = (row && row.like_count) || 0;

    // 仅"首次点赞"发送通知。重复点赞、取消后再点赞均不发送。
    // INSERT OR IGNORE 被跳过时 changes 为 0。
    const inserted = batchResults[0] && batchResults[0].meta && batchResults[0].meta.changes > 0;
    if (inserted && comment.author_id !== user.id) {
      try {
        const prefs = await env.DB.prepare('SELECT notify_like FROM users WHERE id = ?')
          .bind(comment.author_id)
          .first();
        const silent = prefs && prefs.notify_like === 0;

        const preview = (comment.content || '').replace(/\s+/g, ' ').trim();
        const previewShort = preview.length > 60 ? preview.slice(0, 60) + '…' : preview;
        const forumUrl = '/forum?path=' + encodeURIComponent(fullPath);
        const msg = '点赞了你的评论：\n\n「' + previewShort + '」\n\n查看：' + forumUrl;
        context.waitUntil(
          sendMessage(
            env,
            comment.author_id,
            msg,
            {
              id: user.id,
              username: user.username,
            },
            silent,
          ),
        );
      } catch (e) {
        console.warn('[forum-like] 通知失败:', e.message);
      }
    }

    return json({ success: true, liked: true, likeCount: likeCount });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const path = normalizePath(body.path || '');
  const id = String(body.id || '').trim();
  if (!isValidPath(path)) return json({ error: '路径不合法' }, 400);
  if (!id) return json({ error: '缺少评论 ID' }, 400);

  const fullPath = '/' + path;

  try {
    const comment = await checkComment(env, fullPath, id);
    if (!comment) return json({ error: '评论不存在' }, 404);

    const batchResults = await env.DB.batch([
      env.DB.prepare('DELETE FROM forum_likes WHERE comment_id = ? AND user_id = ?').bind(
        id,
        user.id,
      ),

      env.DB.prepare(
        'UPDATE forum_comments SET like_count = (' +
          '  SELECT COUNT(*) FROM forum_likes WHERE comment_id = ?' +
          ') WHERE id = ?',
      ).bind(id, id),

      env.DB.prepare('SELECT like_count FROM forum_comments WHERE id = ?').bind(id),
    ]);

    const row = batchResults[2] && batchResults[2].results && batchResults[2].results[0];
    const likeCount = (row && row.like_count) || 0;

    return json({ success: true, liked: false, likeCount: likeCount });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 路由入口。
//
// 本站在当前部署形态下只注册 onRequest / onRequestGet，仅导出
// onRequestPost / onRequestDelete 的端点会 404（实测）。因此用 onRequest
// 承接，按方法分发给下面的两个处理器。
//
// 这里能安全地按方法分发，是因为 forum-like 的处理器会读取 JSON 请求体，
// 而直接把请求对象透传下去（不做任何 body 预读）不会影响可读性。
export async function onRequest(context) {
  const method = String(context.request.method || '').toUpperCase();
  if (method === 'DELETE') return onRequestDelete(context);
  return onRequestPost(context);
}
