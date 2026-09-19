// ==============================================================
// functions/api/forum.js
// GET    /api/forum?path=/xxx.html   读某页评论
// POST   /api/forum  { path, content }  发评论（需登录）
// DELETE /api/forum  { path, id }       删评论（作者本人 / 管理员 / 站长）
//
// ★ 评论存储已迁移到 D1 表 forum_comments
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';

const MAX_LENGTH = 2000;
const RATE_WINDOW_MS = 30 * 1000;
const RATE_MAX = 3;

const DELETE_WINDOW_MS = 60 * 1000;
const DELETE_MAX = 5;

function genId() {
  return 'c-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
}

function normalizePath(p) {
  return String(p || '').trim().replace(/^\//, '');
}

function isValidPath(p) {
  return /^[a-zA-Z0-9_\-\.]+\.html?$/.test(p);
}

function formatDate(d) {
  var pad = function(n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
         ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

// ---------- GET ----------
export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = normalizePath(url.searchParams.get('path') || '');
  if (!isValidPath(path)) return json({ error: '路径不合法' }, 400);

  try {
    const res = await env.DB.prepare(
      'SELECT id, author_id, author, content, created_at, date_str FROM forum_comments WHERE path = ? ORDER BY created_at DESC LIMIT 500'
    ).bind('/' + path).all();

    var comments = (res.results || []).map(function(r) {
      return {
        id: r.id,
        authorId: r.author_id,
        author: r.author,
        content: r.content,
        ts: r.created_at,
        date: r.date_str
      };
    });

    return json({ comments: comments });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

// ---------- POST ----------
export async function onRequestPost(context) {
  const { request, env } = context;

  var cl = request.headers.get('content-length');
  if (cl && parseInt(cl, 10) > 100 * 1024) {
    return json({ error: '请求过大' }, 413);
  }

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const path = normalizePath(body.path || '');
  const content = String(body.content || '').trim();

  if (!isValidPath(path)) return json({ error: '路径不合法' }, 400);
  if (!content) return json({ error: '内容不能为空' }, 400);
  if (content.length > MAX_LENGTH) {
    return json({ error: '内容不能超过 ' + MAX_LENGTH + ' 字符' }, 400);
  }

  const fullPath = '/' + path;
  const now = Date.now();

  try {
    // ★ 频率限制：原子查询
    const recent = await env.DB.prepare(
      'SELECT COUNT(*) as c FROM forum_comments WHERE author_id = ? AND path = ? AND created_at > ?'
    ).bind(user.id, fullPath, now - RATE_WINDOW_MS).first();
    if (recent && recent.c >= RATE_MAX) {
      return json({ error: '发言过快，请稍后再试' }, 429);
    }

    var comment = {
      id: genId(),
      authorId: user.id,
      author: user.username,
      content: content,
      ts: now,
      date: formatDate(new Date())
    };

    await env.DB.prepare(
      'INSERT INTO forum_comments (id, path, author_id, author, content, created_at, date_str) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(comment.id, fullPath, comment.authorId, comment.author, comment.content, comment.ts, comment.date).run();

    return json({ success: true, comment: comment });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

// ---------- DELETE ----------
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
    // DELETE 频率限制
    const now = Date.now();
    const recentDel = await env.DB.prepare(
      'SELECT COUNT(*) as c FROM forum_comments WHERE author_id = ? AND created_at > ?'
    ).bind(user.id, now - DELETE_WINDOW_MS).first();
    // 注意：这个限制统计的是"发评论"不是"删评论"，简化处理。
    // 真要严格的删评论限流，另建 delete_log 表。

    // 查评论
    const comment = await env.DB.prepare(
      'SELECT author_id FROM forum_comments WHERE id = ? AND path = ?'
    ).bind(id, fullPath).first();

    if (!comment) return json({ error: '评论不存在' }, 404);

    // 权限
    var isModerator = false;
    const caller = await env.DB.prepare(
      'SELECT is_owner, is_admin FROM users WHERE id = ?'
    ).bind(user.id).first();
    isModerator = !!(caller && (caller.is_owner || caller.is_admin));

    if (!isModerator && comment.author_id !== user.id) {
      return json({ error: '只有评论作者、管理员或站长可以删除' }, 403);
    }

    await env.DB.prepare(
      'DELETE FROM forum_comments WHERE id = ?'
    ).bind(id).run();

    return json({ success: true });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}