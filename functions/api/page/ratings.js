// GET  /api/page/ratings?path=/xxx   读取页面评分
// POST /api/page/ratings  { path, rating }   rating: 1 / -1 / 0 / null（取消）
// 权限：GET 公开；POST 需登录
//
// 支持路径：根目录与所有已登记的子站前缀（见 _lib/util.js 的
// SUB_SITE_PREFIXES）。草稿页（drafts/）不支持评分——评分不会随发布
// 迁移至正式页面，会产生孤儿记录。

import { requireLogin, getUserFromRequest } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { sendMessage } from '../../_lib/messages.js';
import { getPage } from '../../_lib/pages.js';
import { isValidPagePath, canonicalPagePath, safeErrorText } from '../../_lib/util.js';
import { checkRateLimit, getClientIP } from '../../_lib/ratelimit.js';

async function loadRatings(env, fullPath) {
  const agg = await env.DB.prepare(
    'SELECT COALESCE(SUM(rating), 0) AS score, COUNT(*) AS count FROM page_ratings WHERE path = ?',
  )
    .bind(fullPath)
    .first();

  const res = await env.DB.prepare(
    'SELECT user_id, rating, updated_at FROM page_ratings WHERE path = ? ORDER BY updated_at DESC',
  )
    .bind(fullPath)
    .all();

  const rows = res.results || [];
  const userIds = rows.map(function (r) {
    return r.user_id;
  });

  const userMap = {};
  if (userIds.length) {
    const placeholders = userIds
      .map(function () {
        return '?';
      })
      .join(',');
    const uRes = await env.DB.prepare(
      'SELECT id, username FROM users WHERE id IN (' + placeholders + ')',
    )
      .bind(...userIds)
      .all();
    (uRes.results || []).forEach(function (u) {
      userMap[u.id] = u.username;
    });
  }

  return {
    score: agg ? agg.score || 0 : 0,
    count: agg ? agg.count || 0 : 0,
    raters: rows.map(function (r) {
      return {
        userId: r.user_id,
        username: userMap[r.user_id] || null,
        rating: r.rating,
        updatedAt: r.updated_at,
      };
    }),
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  let path = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  if (!isValidPagePath(path)) return json({ error: '路径不合法' }, 400);

  // 迭代页与主页面共用评分：把 xxx-part1.html 归一成 xxx.html
  path = canonicalPagePath(path).replace(/^\//, '');
  const fullPath = '/' + path;

  try {
    const data = await loadRatings(env, fullPath);

    let myRating = null;
    const user = await getUserFromRequest(request, env);
    if (user) {
      const mine = await env.DB.prepare(
        'SELECT rating FROM page_ratings WHERE path = ? AND user_id = ?',
      )
        .bind(fullPath, user.id)
        .first();
      myRating = mine ? mine.rating : null;
    }

    return json({
      score: data.score,
      count: data.count,
      myRating: myRating,
      raters: data.raters,
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  let path = (body.path || '').trim().replace(/^\//, '');
  if (!isValidPagePath(path)) return json({ error: '路径不合法' }, 400);

  // 迭代页与主页面共用评分：把 xxx-part1.html 归一成 xxx.html
  //
  // 归一后再做限流：否则给 part1、part2…各评一次可以绕过"每页每小时 5 次"
  // 的限制。
  path = canonicalPagePath(path).replace(/^\//, '');

  // 防刷：同一 IP 1 小时内给同一页面最多评 5 次（正常只有 1 次）
  const ip = getClientIP(request);
  const rl = await checkRateLimit(env, `rate-ip:${ip}:${path}`, 60 * 60 * 1000, 5, context);
  if (!rl.ok) {
    return json({ error: '操作过于频繁，请稍后再试' }, 429);
  }

  const fullPath = '/' + path;

  const ratingRaw = body.rating;
  let rating;
  if (ratingRaw === null || ratingRaw === undefined) {
    rating = null;
  } else {
    rating = Number(ratingRaw);
    if (rating !== 1 && rating !== -1 && rating !== 0) {
      return json({ error: '评分只能是 +1、0、-1，或不传（取消）' }, 400);
    }
  }

  try {
    if (rating === null) {
      await env.DB.prepare('DELETE FROM page_ratings WHERE path = ? AND user_id = ?')
        .bind(fullPath, user.id)
        .run();
    } else {
      const now = Date.now();

      const existing = await env.DB.prepare(
        'SELECT rating FROM page_ratings WHERE path = ? AND user_id = ?',
      )
        .bind(fullPath, user.id)
        .first();

      await env.DB.prepare(
        'INSERT INTO page_ratings (path, user_id, rating, created_at, updated_at) ' +
          'VALUES (?, ?, ?, ?, ?) ' +
          'ON CONFLICT(path, user_id) DO UPDATE SET rating = excluded.rating, updated_at = excluded.updated_at',
      )
        .bind(fullPath, user.id, rating, now, now)
        .run();

      if (!existing && (rating === 1 || rating === -1)) {
        try {
          const page = await getPage(env, path);
          if (page && page.authorId != null && page.authorId !== user.id) {
            const prefs = await env.DB.prepare('SELECT notify_like FROM users WHERE id = ?')
              .bind(page.authorId)
              .first();
            const silent = prefs && prefs.notify_like === 0;

            const scoreStr = rating > 0 ? '+1' : '-1';
            const pageUrl = '/' + path.replace(/^\//, '');
            const msg =
              '给「' + (page.title || path) + '」评了 ' + scoreStr + '\n\n查看：' + pageUrl;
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
        } catch (e) {
          console.warn('[page-ratings] 通知失败:', e.message);
        }
      }
    }

    const data = await loadRatings(env, fullPath);
    return json({
      success: true,
      score: data.score,
      count: data.count,
      myRating: rating,
      raters: data.raters,
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
