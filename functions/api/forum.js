// GET    /api/forum?path=/xxx   读评论（含点赞、楼中楼）
// POST   /api/forum  { path, content, parentId? }
// DELETE /api/forum  { path, id }     删评论（父评论级联删子评论）

import { json, requireLogin, readJsonBody, getUserFromRequest } from '../_lib/auth.js';
import { sendMessage } from '../_lib/messages.js';
import { formatBeijingDate } from '../_lib/util.js';
import { getPage } from '../_lib/pages.js';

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
  return /^(?:drafts\/|sandbox\/)?[a-zA-Z0-9_\-\.]+\.html?$/.test(p);
}

// 从评论内容提取 @提及（最多 5 个，去重）
// 排除围栏代码块（```...```）与行内代码（`...`），
// 避免用户在教程里写 `@someone` 作为示例时被真的通知。
function extractMentions(text) {
  const src = String(text || '');

  // 先剥离围栏代码块（``` 或 ~~~）—— 逐行状态机，正确覆盖两种围栏，
  // 且不依赖配对（未闭合的围栏也会被吞掉剩余内容）。
  // 剥离后的内容用等长空白替换，@ 提取时的偏移不变。
  const lines = src.split('\n');
  const outLines = [];
  let fence = null;   // null / '`' / '~'
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.replace(/^[ \t]+/, '');

    if (!fence) {
      if (/^```/.test(trimmed))      fence = '`';
      else if (/^~~~/.test(trimmed)) fence = '~';

      if (fence) {
        outLines.push(' '.repeat(line.length));
        continue;
      }
      outLines.push(line);
      continue;
    }

    // 已在围栏中 → 检查闭合
    const closeRe = fence === '`' ? /^```/ : /^~~~/;
    if (closeRe.test(trimmed)) {
      fence = null;
    }
    outLines.push(' '.repeat(line.length));
  }

  // 剥离行内代码（仅反引号；~~~ 不用于行内）
  const stripped = outLines.join('\n').replace(/`[^`\n]*`/g, function(m) {
    return ' '.repeat(m.length);
  });

  // 通知上限：一条评论里 @ 的人数没有内容上限，
  // 但最多给前 N 个 @ 发通知（防止一条评论刷 100 个人）。
  // 20 是性能边界 —— 20 次 DB 查 + 20 次 sendMessage 是可接受的量级，
  // 再高会拖慢发评论的响应。正常协作场景很少超过这个数。
  const MAX_MENTION_NOTIFY = 20;

  const re = /@([a-zA-Z0-9_]{3,20})/g;
  const seen = {};
  const out = [];
  let m;
  while ((m = re.exec(stripped)) !== null) {
    const name = m[1];
    if (seen[name]) continue;
    seen[name] = 1;
    out.push(name);
    if (out.length >= MAX_MENTION_NOTIFY) break;
  }
  return out;
}

export async function onRequestGet(context) {
  const { request, env } = context;
  // 编辑副本不显示评论（防止用户以为这里能讨论）
  if (/^drafts\/.+?-edit-[a-z0-9]+\.html?$/i.test(path)) {
    return json({ comments: [] });
  }

  try {
    const res = await env.DB.prepare(
      'SELECT id, parent_id, author_id, author, content, created_at, date_str, like_count ' +
      'FROM forum_comments WHERE path = ? ORDER BY created_at DESC LIMIT 500'
    ).bind('/' + path).all();

    const comments = (res.results || []).map(function(r) {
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

    const user = await getUserFromRequest(request, env);
    if (user && comments.length) {
      const ids = comments.map(function(c) { return c.id; });
      const placeholders = ids.map(function() { return '?'; }).join(',');
      const likesRes = await env.DB.prepare(
        'SELECT comment_id FROM forum_likes WHERE user_id = ? AND comment_id IN (' + placeholders + ')'
      ).bind(user.id, ...ids).all();
      const likedSet = {};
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

export async function onRequestPost(context) {
  const { request, env } = context;

  const cl = request.headers.get('content-length');
  if (cl && parseInt(cl, 10) > 100 * 1024) {
    return json({ error: '请求过大' }, 413);
  }

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const path = normalizePath(body.path || '');
  const content = String(body.content || '').trim();
  const parentId = String(body.parentId || '').trim() || null;

  if (!isValidPath(path)) return json({ error: '路径不合法' }, 400);
  if (!content) return json({ error: '内容不能为空' }, 400);
  // 编辑副本不允许评论（它只是"临时改动版"，讨论应该在原页面上进行）
  if (/^drafts\/.+?-edit-[a-z0-9]+\.html?$/i.test(path)) {
    return json({ error: '编辑副本不支持讨论，请到原页面留言' }, 400);
  }
  if (content.length > MAX_LENGTH) {
    return json({ error: '内容不能超过 ' + MAX_LENGTH + ' 字符' }, 400);
  }

  const fullPath = '/' + path;
  const now = Date.now();

  try {
    if (parentId) {
      // 最多 4 层回复（顶层评论 = 第 0 层，往下最多到第 4 层）。
      // 从 parentId 往上数，数到 null 说明这条父评论深度合法。
      const MAX_DEPTH = 4;
      let cur = parentId;
      let depth = 0;

      while (cur && depth < MAX_DEPTH) {
        const p = await env.DB.prepare(
          'SELECT id, parent_id FROM forum_comments WHERE id = ? AND path = ?'
        ).bind(cur, fullPath).first();
        if (!p) return json({ error: '父评论不存在' }, 404);
        cur = p.parent_id;
        depth++;
      }

      if (cur) {
        return json({ error: '已达最大回复层数' }, 400);
      }
    }

    const comment = {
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

    // 原子性：频率检查 + 插入在同一条 SQL 里完成。
    // D1 的写操作串行执行 —— 并发请求不会突破限制。
    // 用 INSERT ... SELECT ... WHERE 实现"条件插入"：
    //   WHERE 不成立 → 插入 0 行 → meta.changes === 0 → 说明被限流。
    const insertResult = await env.DB.prepare(
      'INSERT INTO forum_comments (id, path, parent_id, author_id, author, content, created_at, date_str, like_count) ' +
      'SELECT ?, ?, ?, ?, ?, ?, ?, ?, 0 ' +
      'WHERE (SELECT COUNT(*) FROM forum_comments WHERE author_id = ? AND created_at > ?) < 5 ' +
      'AND (SELECT COUNT(*) FROM forum_comments WHERE author_id = ? AND path = ? AND created_at > ?) < ?'
    ).bind(
      comment.id, fullPath, comment.parentId,
      comment.authorId, comment.author, comment.content,
      comment.ts, comment.date,
      user.id, now - RATE_WINDOW_MS,
      user.id, fullPath, now - RATE_WINDOW_MS, RATE_MAX
    ).run();

    if (!insertResult.meta || insertResult.meta.changes === 0) {
      return json({ error: '发言过快，请稍后再试' }, 429);
    }

    // @ 提及通知
    try {
      const mentions = extractMentions(content);
      if (mentions.length) {
        const placeholders = mentions.map(function() { return '?'; }).join(',');
        const uStmt = env.DB.prepare(
          'SELECT id, username, notify_mention FROM users WHERE username IN (' + placeholders + ')'
        );
        const uRes = await uStmt.bind(...mentions).all();
        const users = uRes.results || [];

        if (users.length) {
          const forumUrl = '/forum?path=' + encodeURIComponent(fullPath);
          const preview = content.length > 80
            ? content.slice(0, 80) + '…'
            : content;
          const msg = '有人在评论中提到了你：\n\n' + preview + '\n\n查看：' + forumUrl;

          for (let i = 0; i < users.length; i++) {
            if (users[i].id === user.id) continue;   // 不通知自己
            const silent = users[i].notify_mention === 0;
            context.waitUntil(sendMessage(env, users[i].id, msg, {
              id: user.id,
              username: user.username
            }, silent));
          }
        }
      }
    } catch (e) {
      console.warn('[forum] @ 通知失败:', e.message);
    }

    // 回复通知：通知被回复的评论作者
    // 若 @ 提及里已经包含了他，则不重复发
    if (parentId) {
      try {
        const parentAuthor = await env.DB.prepare(
          'SELECT author_id, author FROM forum_comments WHERE id = ? AND path = ?'
        ).bind(parentId, fullPath).first();

        if (parentAuthor && parentAuthor.author_id !== user.id) {
          const mentions = extractMentions(content);
          // 用 authorId 查当前用户名，而不是 parentAuthor.author 快照。
          // 评论作者改过名后，快照名和当前名不一致，@ 提及判断会失效 →
          // 先发"回复通知"，@ 提及又发一条，重复打扰。
          let parentUsername = parentAuthor.author || '';
          try {
            const pRow = await env.DB.prepare(
              'SELECT username FROM users WHERE id = ?'
            ).bind(parentAuthor.author_id).first();
            if (pRow && pRow.username) parentUsername = pRow.username;
          } catch (e) {}
          const alreadyMentioned = parentUsername && mentions.indexOf(parentUsername) !== -1;

          if (!alreadyMentioned) {
            const prefs = await env.DB.prepare(
              'SELECT notify_reply FROM users WHERE id = ?'
            ).bind(parentAuthor.author_id).first();
            const silent = prefs && prefs.notify_reply === 0;

            const preview = content.length > 60 ? content.slice(0, 60) + '…' : content;
            const forumUrl = '/forum?path=' + encodeURIComponent(fullPath);
            const msg = '回复了你的评论：\n\n「' + preview + '」\n\n查看：' + forumUrl;
            context.waitUntil(sendMessage(env, parentAuthor.author_id, msg, {
              id: user.id,
              username: user.username
            }, silent));
          }
        }
      } catch (e) {
        console.warn('[forum] 回复通知失败:', e.message);
      }
    }

    // 顶级评论通知：通知页面作者
    // 若评论里 @ 了页面作者，@ 提及通知已经发过，这里跳过
    if (!parentId) {
      try {
        const page = await getPage(env, path);
        if (page && page.authorId != null && page.authorId !== user.id) {
          const mentions = extractMentions(content);
          // 同样用 authorId 查当前名，避免快照名过期导致的重复通知
          let authorName = page.author || '';
          try {
            const aRow = await env.DB.prepare(
              'SELECT username FROM users WHERE id = ?'
            ).bind(page.authorId).first();
            if (aRow && aRow.username) authorName = aRow.username;
          } catch (e) {}
          const alreadyMentioned = authorName && mentions.indexOf(authorName) !== -1;

          if (!alreadyMentioned) {
            const prefs = await env.DB.prepare(
              'SELECT notify_reply FROM users WHERE id = ?'
            ).bind(page.authorId).first();
            const silent = prefs && prefs.notify_reply === 0;

            const preview = content.length > 60 ? content.slice(0, 60) + '…' : content;
            const forumUrl = '/forum?path=' + encodeURIComponent(fullPath);
            const msg = '评论了你创建的页面「' + (page.title || path) + '」：\n\n「' + preview + '」\n\n查看：' + forumUrl;
            context.waitUntil(sendMessage(env, page.authorId, msg, {
              id: user.id,
              username: user.username
            }, silent));
          }
        }
      } catch (e) {
        console.warn('[forum] 页面评论通知失败:', e.message);
      }
    }

    return json({ success: true, comment: comment });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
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
    const comment = await env.DB.prepare(
      'SELECT author_id FROM forum_comments WHERE id = ? AND path = ?'
    ).bind(id, fullPath).first();

    if (!comment) return json({ error: '评论不存在' }, 404);

    const caller = await env.DB.prepare(
      'SELECT is_owner, is_admin FROM users WHERE id = ?'
    ).bind(user.id).first();
    const isModerator = !!(caller && (caller.is_owner || caller.is_admin));

    if (!isModerator && comment.author_id !== user.id) {
      return json({ error: '只有评论作者、管理员或站长可以删除' }, 403);
    }

    // 频率限制（管理员放宽）
    const now = Date.now();
    const limitWindow = 60 * 1000;
    const limitMax = isModerator ? 30 : 5;

    const cntRow = await env.DB.prepare(
      'SELECT COUNT(*) AS c FROM forum_delete_log WHERE user_id = ? AND deleted_at > ?'
    ).bind(user.id, now - limitWindow).first();
    const recentDeletes = cntRow ? cntRow.c : 0;

    if (recentDeletes >= limitMax) {
      return json({
        error: '删除过于频繁，请稍后再试（每分钟最多 ' + limitMax + ' 条）'
      }, 429);
    }

    // 递归查出所有后代 ID（包括自己）—— 用 SQLite 的递归 CTE，
    // 一次性拿到整棵子树，不用在应用层递归查询
    const descRes = await env.DB.prepare(
      'WITH RECURSIVE descendants(id) AS (' +
      '  SELECT id FROM forum_comments WHERE id = ?' +
      '  UNION ALL' +
      '  SELECT c.id FROM forum_comments c' +
      '  INNER JOIN descendants d ON c.parent_id = d.id' +
      ') SELECT id FROM descendants'
    ).bind(id).all();

    const toDelete = (descRes.results || []).map(function(r) { return r.id; });

    const placeholders = toDelete.map(function() { return '?'; }).join(',');
    // 用 batch 保证原子性 —— 两条独立 .run() 时第二条失败会在
    // forum_likes 里留下指向已删评论的孤儿记录。
    await env.DB.batch([
      env.DB.prepare(
        'DELETE FROM forum_likes WHERE comment_id IN (' + placeholders + ')'
      ).bind(...toDelete),
      env.DB.prepare(
        'DELETE FROM forum_comments WHERE id IN (' + placeholders + ')'
      ).bind(...toDelete)
    ]);

    // 删除日志：1 次删除操作记 1 条（不按子评论数量放大）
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