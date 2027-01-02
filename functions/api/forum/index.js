// GET    /api/forum?path=/xxx   读评论（含点赞状态、楼中楼）
// POST   /api/forum             发表评论
// DELETE /api/forum             删除评论（父评论级联删除子评论）
// 权限：GET 公开；POST / DELETE 需登录

import { requireLogin, getUserFromRequest } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { sendMessage } from '../../_lib/messages.js';
import { formatBeijingDate, isValidCommentPath, isEditCopyPath, canonicalPagePath, safeErrorText } from '../../_lib/util.js';
import { getPage } from '../../_lib/pages.js';

const MAX_LENGTH = 2000;
const RATE_WINDOW_MS = 30 * 1000;
const RATE_MAX = 3;

// 单条评论内 @ 提及的通知上限。一条评论中的 @ 数量本身无上限，
// 但最多对前 N 个用户发送通知，以避免单条评论触发大量数据库查询
// 与消息写入。20 为性能边界，正常协作场景远低于此值。
const MAX_MENTION_NOTIFY = 20;

function genId() {
  return 'c-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
}

function normalizePath(p) {
  let s = String(p || '').trim();
  // 兼容可能存在的双重编码或未解码的 %2F
  // 如果包含 %2F 或 %252F，先替换为 /
  s = s.replace(/%2F/gi, '/').replace(/%252F/gi, '/');

  // 尝试进行一次 decodeURIComponent，应对特殊字符
  try {
    s = decodeURIComponent(s);
  } catch (e) {
    // 如果解码失败（比如本身就是正常的 % 字符），保留原样
  }

  // 统一去除开头所有的斜杠
  s = s.replace(/^\/+/, '');

  // 迭代页与主页面共用讨论区。
  //
  // xxx-part1.html / xxx-part2.html … 的评论统一记在 xxx.html 下，
  // 这样同一篇内容拆成多页时，读者仍在同一个讨论里说话。
  //
  // 归一放在这里，GET（读列表）、POST（发评论）、DELETE（删评论）
  // 三个入口都会经过，不需要各改一次。
  return canonicalPagePath(s).replace(/^\/+/, '');
}

// 从评论内容提取 @ 提及，去重后最多返回 MAX_MENTION_NOTIFY 个用户名
//
// 需排除围栏代码块（``` 与 ~~~）与行内代码（`...`），否则用户在
// 教程中以 `@someone` 作为示例时会被真实通知。
function extractMentions(text) {
  const src = String(text || '');

  // 逐行状态机剥离围栏代码块。不依赖配对——未闭合的围栏会吞掉
  // 剩余内容，该行为是保守方向：宁可多剥离，不可漏剥离。剥离时
  // 用等长空白替换，以保持 @ 的偏移量不变。
  const lines = src.split('\n');
  const outLines = [];
  let fence = null; // null / '`' / '~'
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.replace(/^[ \t]+/, '');

    if (!fence) {
      if (/^```/.test(trimmed)) fence = '`';
      else if (/^~~~/.test(trimmed)) fence = '~';

      if (fence) {
        outLines.push(' '.repeat(line.length));
        continue;
      }
      outLines.push(line);
      continue;
    }

    const closeRe = fence === '`' ? /^```/ : /^~~~/;
    if (closeRe.test(trimmed)) {
      fence = null;
    }
    outLines.push(' '.repeat(line.length));
  }

  // 剥离行内代码（仅反引号；~~~ 不用于行内）
  const stripped = outLines.join('\n').replace(/`[^`\n]*`/g, function (m) {
    return ' '.repeat(m.length);
  });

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
  const url = new URL(request.url);
  let path = normalizePath(url.searchParams.get('path') || '');
  if (path && !/\.[a-z0-9]+$/i.test(path)) {
    path += '.html';
  }
  if (!isValidCommentPath(path)) {
    return json({ error: '路径不合法' }, 400);
  }

  if (isEditCopyPath(path)) {
    return json({ comments: [] });
  }

  try {
    const fullPath = '/' + path;

    const user = await getUserFromRequest(request, env);
    const viewerId = user ? user.id : 0;

    // ---------- 分页 ----------
    //
    // 评论是树形结构（parent_id 指向父评论），不能简单按时间戳切片——
    // 那样会把某个顶层评论的回复拆到两页。正确做法是：
    //   1. 对顶层评论（parent_id IS NULL）分页
    //   2. 本页所有顶层评论的**全部后代**一次性取出
    //
    // 这样每页的内容是完整的讨论线程，不会出现"回复悬空"。
    //
    // 参数：page（从 1 开始）、pageSize（默认 30，上限 100）
    // 返回 total / pages / hasMore，供前端做"加载更多"。

    const pageRaw = parseInt(url.searchParams.get('page') || '1', 10);
    const page = Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1;
    const sizeRaw = parseInt(url.searchParams.get('pageSize') || '30', 10);
    const pageSize = Math.min(Number.isFinite(sizeRaw) && sizeRaw > 0 ? sizeRaw : 30, 100);

    // 顶层评论总数
    const countRow = await env.DB.prepare(
      'SELECT COUNT(*) AS c FROM forum_comments WHERE path = ? AND parent_id IS NULL',
    )
      .bind(fullPath)
      .first();
    const totalTop = (countRow && countRow.c) || 0;
    const totalPages = Math.max(1, Math.ceil(totalTop / pageSize));

    // 本页的顶层评论 id。按时间正序，翻页从最新一页往回看更符合直觉时
    // 可以改成 DESC 后反转——这里保持正序，与原先全量返回的顺序一致。
    const topRows = await env.DB.prepare(
      'SELECT id FROM forum_comments WHERE path = ? AND parent_id IS NULL ' +
        'ORDER BY created_at ASC LIMIT ? OFFSET ?',
    )
      .bind(fullPath, pageSize, (page - 1) * pageSize)
      .all();

    const topIds = (topRows.results || []).map(function (r) {
      return r.id;
    });

    if (topIds.length === 0) {
      return json({
        comments: [],
        page: page,
        pageSize: pageSize,
        totalTop: totalTop,
        totalPages: totalPages,
        hasMore: false,
      });
    }

    // 递归收集这些顶层评论的全部后代 id。
    // 层数上限 4（与发帖时的 MAX_DEPTH 一致），所以最多查 4 轮。
    const idSet = new Set(topIds);
    let frontier = topIds.slice();
    for (let depth = 0; depth < 4 && frontier.length > 0; depth++) {
      const ph = frontier.map(() => '?').join(',');
      const childRows = await env.DB.prepare(
        'SELECT id FROM forum_comments WHERE path = ? AND parent_id IN (' + ph + ')',
      )
        .bind(fullPath, ...frontier)
        .all();

      const next = [];
      (childRows.results || []).forEach(function (r) {
        if (!idSet.has(r.id)) {
          idSet.add(r.id);
          next.push(r.id);
        }
      });
      frontier = next;
    }

    const allIds = Array.from(idSet);
    const ph = allIds.map(() => '?').join(',');

    const rows = await env.DB.prepare(
      'SELECT c.id, c.parent_id, c.author_id, c.author, c.content, ' +
        '       c.created_at, c.date_str, c.like_count, ' +
        '       EXISTS(SELECT 1 FROM forum_likes WHERE comment_id = c.id AND user_id = ?) AS liked_by_me ' +
        'FROM forum_comments c WHERE c.id IN (' +
        ph +
        ') ORDER BY c.created_at ASC',
    )
      .bind(viewerId, ...allIds)
      .all();

    const list = rows.results || [];
    const comments = list.map(function (r) {
      return {
        id: r.id,
        parentId: r.parent_id || null,
        authorId: r.author_id,
        author: r.author,
        content: r.content,
        ts: r.created_at,
        date: r.date_str || formatBeijingDate(r.created_at),
        likeCount: Number(r.like_count) || 0,
        likedByMe: !!r.liked_by_me,
      };
    });

    return json({
      comments: comments,
      page: page,
      pageSize: pageSize,
      totalTop: totalTop,
      totalPages: totalPages,
      hasMore: page < totalPages,
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const url = new URL(request.url);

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

  // 前端把 path 放在 body 里（与 DELETE 一致）；同时兼容 ?path= 旧传法
  const path = normalizePath(body.path || url.searchParams.get('path') || '');

  const content = String(body.content || '').trim();
  const parentId = String(body.parentId || '').trim() || null;

  if (!isValidCommentPath(path)) return json({ error: '路径不合法' }, 400);
  if (!content) return json({ error: '内容不能为空' }, 400);
  if (isEditCopyPath(path)) {
    return json({ error: '编辑副本不支持讨论，请到原页面留言' }, 400);
  }
  if (content.length > MAX_LENGTH) {
    return json({ error: '内容不能超过 ' + MAX_LENGTH + ' 字符' }, 400);
  }

  const fullPath = '/' + path;
  const now = Date.now();

  try {
    if (parentId) {
      const MAX_DEPTH = 4;
      let cur = parentId;
      let depth = 0;

      while (cur && depth < MAX_DEPTH) {
        const p = await env.DB.prepare(
          'SELECT id, parent_id FROM forum_comments WHERE id = ? AND path = ?',
        )
          .bind(cur, fullPath)
          .first();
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
      likedByMe: false,
    };

    const insertResult = await env.DB.prepare(
      'INSERT INTO forum_comments (id, path, parent_id, author_id, author, content, created_at, date_str, like_count) ' +
        'SELECT ?, ?, ?, ?, ?, ?, ?, ?, 0 ' +
        'WHERE (SELECT COUNT(*) FROM forum_comments WHERE author_id = ? AND created_at > ?) < 5 ' +
        'AND (SELECT COUNT(*) FROM forum_comments WHERE author_id = ? AND path = ? AND created_at > ?) < ?',
    )
      .bind(
        comment.id,
        fullPath,
        comment.parentId,
        comment.authorId,
        comment.author,
        comment.content,
        comment.ts,
        comment.date,
        user.id,
        now - RATE_WINDOW_MS,
        user.id,
        fullPath,
        now - RATE_WINDOW_MS,
        RATE_MAX,
      )
      .run();

    if (!insertResult.meta || insertResult.meta.changes === 0) {
      return json({ error: '发言过快，请稍后再试' }, 429);
    }

    try {
      const mentions = extractMentions(content);
      if (mentions.length) {
        const placeholders = mentions
          .map(function () {
            return '?';
          })
          .join(',');
        const uStmt = env.DB.prepare(
          'SELECT id, username, notify_mention FROM users WHERE username IN (' + placeholders + ')',
        );
        const uRes = await uStmt.bind(...mentions).all();
        const users = uRes.results || [];

        if (users.length) {
          const forumUrl = '/forum?path=' + encodeURIComponent(fullPath);
          const preview = content.length > 80 ? content.slice(0, 80) + '…' : content;
          const msg = '有人在评论中提到了你：\n\n' + preview + '\n\n查看：' + forumUrl;

          for (let i = 0; i < users.length; i++) {
            if (users[i].id === user.id) continue;
            const silent = users[i].notify_mention === 0;
            context.waitUntil(
              sendMessage(
                env,
                users[i].id,
                msg,
                {
                  id: user.id,
                  username: user.username,
                },
                silent,
              ),
            );
          }
        }
      }
    } catch (e) {
      console.warn('[forum] @ 通知失败:', e.message);
    }

    if (parentId) {
      try {
        const parentAuthor = await env.DB.prepare(
          'SELECT author_id, author FROM forum_comments WHERE id = ? AND path = ?',
        )
          .bind(parentId, fullPath)
          .first();

        if (parentAuthor && parentAuthor.author_id !== user.id) {
          const mentions = extractMentions(content);
          let parentUsername = parentAuthor.author || '';
          try {
            const pRow = await env.DB.prepare('SELECT username FROM users WHERE id = ?')
              .bind(parentAuthor.author_id)
              .first();
            if (pRow && pRow.username) parentUsername = pRow.username;
          } catch (e) {}
          const alreadyMentioned = parentUsername && mentions.indexOf(parentUsername) !== -1;

          if (!alreadyMentioned) {
            const prefs = await env.DB.prepare('SELECT notify_reply FROM users WHERE id = ?')
              .bind(parentAuthor.author_id)
              .first();
            const silent = prefs && prefs.notify_reply === 0;

            const preview = content.length > 60 ? content.slice(0, 60) + '…' : content;
            const forumUrl = '/forum?path=' + encodeURIComponent(fullPath);
            const msg = '回复了你的评论：\n\n「' + preview + '」\n\n查看：' + forumUrl;
            context.waitUntil(
              sendMessage(
                env,
                parentAuthor.author_id,
                msg,
                {
                  id: user.id,
                  username: user.username,
                },
                silent,
              ),
            );
          }
        }
      } catch (e) {
        console.warn('[forum] 回复通知失败:', e.message);
      }
    }

    if (!parentId) {
      try {
        const page = await getPage(env, path);
        if (page && page.authorId != null && page.authorId !== user.id) {
          const mentions = extractMentions(content);
          let authorName = page.author || '';
          try {
            const aRow = await env.DB.prepare('SELECT username FROM users WHERE id = ?')
              .bind(page.authorId)
              .first();
            if (aRow && aRow.username) authorName = aRow.username;
          } catch (e) {}
          const alreadyMentioned = authorName && mentions.indexOf(authorName) !== -1;

          if (!alreadyMentioned) {
            const prefs = await env.DB.prepare('SELECT notify_reply FROM users WHERE id = ?')
              .bind(page.authorId)
              .first();
            const silent = prefs && prefs.notify_reply === 0;

            const preview = content.length > 60 ? content.slice(0, 60) + '…' : content;
            const forumUrl = '/forum?path=' + encodeURIComponent(fullPath);
            const msg =
              '评论了你创建的页面「' +
              (page.title || path) +
              '」：\n\n「' +
              preview +
              '」\n\n查看：' +
              forumUrl;
            context.waitUntil(
              sendMessage(
                env,
                page.authorId,
                msg,
                {
                  id: user.id,
                  username: user.username,
                },
                silent,
              ),
            );
          }
        }
      } catch (e) {
        console.warn('[forum] 页面评论通知失败:', e.message);
      }
    }

    return json({ success: true, comment: comment });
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

  if (!isValidCommentPath(path)) return json({ error: '路径不合法' }, 400);
  if (!id) return json({ error: '缺少评论 ID' }, 400);

  const fullPath = '/' + path;

  try {
    const comment = await env.DB.prepare(
      'SELECT author_id FROM forum_comments WHERE id = ? AND path = ?',
    )
      .bind(id, fullPath)
      .first();

    if (!comment) return json({ error: '评论不存在' }, 404);

    const caller = await env.DB.prepare('SELECT is_owner, is_admin FROM users WHERE id = ?')
      .bind(user.id)
      .first();
    const isModerator = !!(caller && (caller.is_owner || caller.is_admin));

    if (!isModerator && comment.author_id !== user.id) {
      return json({ error: '只有评论作者、管理员或站长可以删除' }, 403);
    }

    const now = Date.now();
    const limitWindow = 60 * 1000;
    const limitMax = isModerator ? 30 : 5;

    const cntRow = await env.DB.prepare(
      'SELECT COUNT(*) AS c FROM forum_delete_log WHERE user_id = ? AND deleted_at > ?',
    )
      .bind(user.id, now - limitWindow)
      .first();
    const recentDeletes = cntRow ? cntRow.c : 0;

    if (recentDeletes >= limitMax) {
      return json(
        {
          error: '删除过于频繁，请稍后再试（每分钟最多 ' + limitMax + ' 条）',
        },
        429,
      );
    }

    const descRes = await env.DB.prepare(
      'WITH RECURSIVE descendants(id) AS (' +
        '  SELECT id FROM forum_comments WHERE id = ?' +
        '  UNION ALL' +
        '  SELECT c.id FROM forum_comments c' +
        '  INNER JOIN descendants d ON c.parent_id = d.id' +
        ') SELECT id FROM descendants',
    )
      .bind(id)
      .all();

    const toDelete = (descRes.results || []).map(function (r) {
      return r.id;
    });

    const placeholders = toDelete
      .map(function () {
        return '?';
      })
      .join(',');
    await env.DB.batch([
      env.DB.prepare('DELETE FROM forum_likes WHERE comment_id IN (' + placeholders + ')').bind(
        ...toDelete,
      ),
      env.DB.prepare('DELETE FROM forum_comments WHERE id IN (' + placeholders + ')').bind(
        ...toDelete,
      ),
    ]);

    try {
      await env.DB.prepare('INSERT INTO forum_delete_log (user_id, deleted_at) VALUES (?, ?)')
        .bind(user.id, now)
        .run();
    } catch (e) {
      console.warn('[forum delete] 记录日志失败:', e.message);
    }

    return json({ success: true, deleted: toDelete.length });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
