// ==============================================================
// functions/api/forum.js
// GET    /api/forum?path=/xxx.html   读某页评论（含点赞、楼中楼）
// POST   /api/forum  { path, content, parentId? }
// DELETE /api/forum  { path, id }     删评论（父评论级联删子评论）
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { sendMessage } from '../_lib/messages.js';
import { formatBeijingDate } from '../_lib/datetime.js';

const MAX_LENGTH = 2000;
const RATE_WINDOW_MS = 30 * 1000;
const RATE_MAX = 3;

function genId() {
  return 'c-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
}

function normalizePath(p) {
  return String(p || '').trim().replace(/^\//, '');
}

function isValidPath(p) {
  return /^[a-zA-Z0-9_\-\.]+\.html?$/.test(p);
}

//  从评论内容提取 @提及（最多 5 个，去重）
function extractMentions(text) {
  const re = /@([a-zA-Z0-9_]{3,20})/g;
  const seen = {};
  const out = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    const name = m[1];
    if (seen[name]) continue;
    seen[name] = 1;
    out.push(name);
    if (out.length >= 5) break;
  }
  return out;
}

// ---------- GET ----------
export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = normalizePath(url.searchParams.get('path') || '');
  if (!isValidPath(path)) return json({ error: '路径不合法' }, 400);

  try {
    const res = await env.DB.prepare(
      'SELECT id, parent_id, author_id, author, content, created_at, date_str, like_count ' +
      'FROM forum_comments WHERE path = ? ORDER BY created_at DESC LIMIT 500'
    ).bind('/' + path).all();

    var comments = (res.results || []).map(function(r) {
      return {
        id: r.id,
        parentId: r.parent_id || null,
        authorId: r.author_id,
        author: r.author,
        content: r.content,
        ts: r.created_at,
        date: r.date_str,
        likeCount: r.like_count || 0,
        likedByMe: false
      };
    });

    // 当前用户点赞过的评论
    const user = await getUserFromRequest(request, env);
    if (user && comments.length) {
      const ids = comments.map(function(c) { return c.id; });
      const placeholders = ids.map(function() { return '?'; }).join(',');
      const likesRes = await env.DB.prepare(
        'SELECT comment_id FROM forum_likes WHERE user_id = ? AND comment_id IN (' + placeholders + ')'
      ).bind(user.id, ...ids).all();
      var likedSet = {};
      (likesRes.results || []).forEach(function(r) { likedSet[r.comment_id] = 1; });
      comments.forEach(function(c) {
        if (likedSet[c.id]) c.likedByMe = true;
      });
    }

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
  const parentId = String(body.parentId || '').trim() || null;

  if (!isValidPath(path)) return json({ error: '路径不合法' }, 400);
  if (!content) return json({ error: '内容不能为空' }, 400);
  if (content.length > MAX_LENGTH) {
    return json({ error: '内容不能超过 ' + MAX_LENGTH + ' 字符' }, 400);
  }

  const fullPath = '/' + path;
  const now = Date.now();

  try {
    //  全站频率限制：30 秒内全站最多 5 条（兜底）
    const globalRecent = await env.DB.prepare(
      'SELECT COUNT(*) as c FROM forum_comments WHERE author_id = ? AND created_at > ?'
    ).bind(user.id, now - RATE_WINDOW_MS).first();
    if (globalRecent && globalRecent.c >= 5) {
      return json({ error: '发言过快，请稍后再试' }, 429);
    }

    //  单页频率限制：30 秒内同一页面最多 3 条
    const recent = await env.DB.prepare(
      'SELECT COUNT(*) as c FROM forum_comments WHERE author_id = ? AND path = ? AND created_at > ?'
    ).bind(user.id, fullPath, now - RATE_WINDOW_MS).first();
    if (recent && recent.c >= RATE_MAX) {
      return json({ error: '发言过快，请稍后再试' }, 429);
    }

    // 父评论校验
    if (parentId) {
      const parent = await env.DB.prepare(
        'SELECT id, parent_id FROM forum_comments WHERE id = ? AND path = ?'
      ).bind(parentId, fullPath).first();
      if (!parent) return json({ error: '父评论不存在' }, 404);
      //  只允许两层：不能回复"已经是子评论"的评论
      if (parent.parent_id != null) {
        return json({ error: '只能回复顶级评论' }, 400);
      }
    }

    var comment = {
      id: genId(),
      parentId: parentId,
      authorId: user.id,
      author: user.username,
      content: content,
      ts: now,
      date: formatBeijingDate(),
      likeCount: 0,
      likedByMe: false
    };

    await env.DB.prepare(
      'INSERT INTO forum_comments (id, path, parent_id, author_id, author, content, created_at, date_str, like_count) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)'
    ).bind(
      comment.id, fullPath, comment.parentId,
      comment.authorId, comment.author, comment.content,
      comment.ts, comment.date
    ).run();

    //  @ 提及通知
    try {
      const mentions = extractMentions(content);
      if (mentions.length) {
        const placeholders = mentions.map(function () { return '?'; }).join(',');
        const uStmt = env.DB.prepare(
          'SELECT id, username FROM users WHERE username IN (' + placeholders + ')'
        );
        const uRes = await uStmt.bind(...mentions).all();
        const users = uRes.results || [];

        if (users.length) {
          const forumUrl = '/forum#path=' + encodeURIComponent(fullPath);
          const preview = content.length > 80
            ? content.slice(0, 80) + '…'
            : content;
          const msg = '有人在评论中提到了你：\n\n' + preview + '\n\n查看：' + forumUrl;

          for (let i = 0; i < users.length; i++) {
            if (users[i].id === user.id) continue;   // 不通知自己
            await sendMessage(env, users[i].id, msg, {
              id: user.id,
              username: user.username
            });
          }
        }
      }
    } catch (e) {
      console.warn('[forum] @ 通知失败:', e.message);
    }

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
    const comment = await env.DB.prepare(
      'SELECT author_id FROM forum_comments WHERE id = ? AND path = ?'
    ).bind(id, fullPath).first();

    if (!comment) return json({ error: '评论不存在' }, 404);

    var isModerator = false;
    const caller = await env.DB.prepare(
      'SELECT is_owner, is_admin FROM users WHERE id = ?'
    ).bind(user.id).first();
    isModerator = !!(caller && (caller.is_owner || caller.is_admin));

    if (!isModerator && comment.author_id !== user.id) {
      return json({ error: '只有评论作者、管理员或站长可以删除' }, 403);
    }

    //  频率限制（管理员放宽）
    var now = Date.now();
    var limitWindow = 60 * 1000;
    var limitMax = isModerator ? 30 : 5;

    var cntRow = await env.DB.prepare(
      'SELECT COUNT(*) AS c FROM forum_delete_log WHERE user_id = ? AND deleted_at > ?'
    ).bind(user.id, now - limitWindow).first();
    var recentDeletes = cntRow ? cntRow.c : 0;

    if (recentDeletes >= limitMax) {
      return json({
        error: '删除过于频繁，请稍后再试（每分钟最多 ' + limitMax + ' 条）'
      }, 429);
    }

    //  找出所有要删的 id（父评论 + 子评论）
    const childRes = await env.DB.prepare(
      'SELECT id FROM forum_comments WHERE parent_id = ?'
    ).bind(id).all();
    var toDelete = [id].concat((childRes.results || []).map(function(r) { return r.id; }));

    var placeholders = toDelete.map(function() { return '?'; }).join(',');
    await env.DB.prepare(
      'DELETE FROM forum_likes WHERE comment_id IN (' + placeholders + ')'
    ).bind(...toDelete).run();
    await env.DB.prepare(
      'DELETE FROM forum_comments WHERE id IN (' + placeholders + ')'
    ).bind(...toDelete).run();

    //  记录删除日志：1 次删除操作记 1 条
    //    和"发评论按帖子条数限流"语义对齐 —— 不按子评论条数放大
    try {
      await env.DB.prepare(
        'INSERT INTO forum_delete_log (user_id, deleted_at) VALUES (?, ?)'
      ).bind(user.id, now).run();
    } catch (e) {
      console.warn('[forum delete] 记录日志失败:', e.message);
    }

    return json({ success: true, deleted: toDelete.length });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}