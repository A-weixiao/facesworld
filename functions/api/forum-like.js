// ==============================================================
// functions/api/forum-like.js
// POST   /api/forum-like  { path, id }   点赞
// DELETE /api/forum-like  { path, id }   取消点赞
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';

function normalizePath(p) {
  return String(p || '').trim().replace(/^\//, '');
}
function isValidPath(p) {
  return /^[a-zA-Z0-9_\-\.]+\.html?$/.test(p);
}

async function checkComment(env, fullPath, id) {
  return await env.DB.prepare(
    'SELECT id FROM forum_comments WHERE id = ? AND path = ?'
  ).bind(id, fullPath).first();
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const path = normalizePath(body.path || '');
  const id = String(body.id || '').trim();
  if (!isValidPath(path)) return json({ error: '路径不合法' }, 400);
  if (!id) return json({ error: '缺少评论 ID' }, 400);

  const fullPath = '/' + path;

  try {
    const comment = await checkComment(env, fullPath, id);
    if (!comment) return json({ error: '评论不存在' }, 404);

    var now = Date.now();

    //  INSERT + UPDATE + SELECT 三步合并成一次 batch
    //  注意：batch 内语句是顺序执行的，SELECT 拿到的是 UPDATE 之后的值
    const batchResults = await env.DB.batch([
      env.DB.prepare(
        'INSERT OR IGNORE INTO forum_likes (comment_id, user_id, created_at) VALUES (?, ?, ?)'
      ).bind(id, user.id, now),

      env.DB.prepare(
        'UPDATE forum_comments SET like_count = like_count + 1 ' +
        'WHERE id = ? AND (SELECT COUNT(*) FROM forum_likes WHERE comment_id = ? AND user_id = ?) > 0'
      ).bind(id, id, user.id),

      env.DB.prepare(
        'SELECT like_count FROM forum_comments WHERE id = ?'
      ).bind(id)
    ]);

    //  batchResults[2] 是 SELECT 的结果
    var row = batchResults[2] && batchResults[2].results && batchResults[2].results[0];
    var likeCount = (row && row.like_count) || 0;

    return json({ success: true, liked: true, likeCount: likeCount });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const path = normalizePath(body.path || '');
  const id = String(body.id || '').trim();
  if (!isValidPath(path)) return json({ error: '路径不合法' }, 400);
  if (!id) return json({ error: '缺少评论 ID' }, 400);

  const fullPath = '/' + path;

  try {
    const comment = await checkComment(env, fullPath, id);
    if (!comment) return json({ error: '评论不存在' }, 404);

    const batchResults = await env.DB.batch([
      env.DB.prepare(
        'DELETE FROM forum_likes WHERE comment_id = ? AND user_id = ?'
      ).bind(id, user.id),

      env.DB.prepare(
        'UPDATE forum_comments SET like_count = MAX(0, like_count - 1) ' +
        'WHERE id = ? AND NOT EXISTS (' +
        '  SELECT 1 FROM forum_likes WHERE comment_id = ? AND user_id = ?' +
        ')'
      ).bind(id, id, user.id),

      env.DB.prepare(
        'SELECT like_count FROM forum_comments WHERE id = ?'
      ).bind(id)
    ]);

    var row = batchResults[2] && batchResults[2].results && batchResults[2].results[0];
    var likeCount = (row && row.like_count) || 0;

    return json({ success: true, liked: false, likeCount: likeCount });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}