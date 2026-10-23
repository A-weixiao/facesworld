// GET  /api/page-ratings?path=/xxx   读取页面评分
// POST /api/page-ratings  { path, rating }   rating: 1 / -1 / 0 / null（取消）
// 权限：GET 公开；POST 需登录
//
// 支持路径：根目录、sandbox/、download/、admin/、other/。
// 草稿页（drafts/）不支持评分——评分不会随发布迁移至正式页面，
// 会产生孤儿记录。

import { json, requireLogin, readJsonBody, getUserFromRequest } from '../_lib/auth.js';
import { sendMessage } from '../_lib/messages.js';
import { getPage } from '../_lib/pages.js';

function isValidPath(p) {
  return /^(?:sandbox\/|download\/|admin\/|other\/)?[a-zA-Z0-9_\-\.]+\.html?$/.test(p);
}

async function loadRatings(env, fullPath) {
  const agg = await env.DB.prepare(
    'SELECT COALESCE(SUM(rating), 0) AS score, COUNT(*) AS count FROM page_ratings WHERE path = ?'
  ).bind(fullPath).first();

  const res = await env.DB.prepare(
    'SELECT user_id, rating, updated_at FROM page_ratings WHERE path = ? ORDER BY updated_at DESC'
  ).bind(fullPath).all();

  const rows = res.results || [];
  const userIds = rows.map(function(r) { return r.user_id; });

  const userMap = {};
  if (userIds.length) {
    const placeholders = userIds.map(function() { return '?'; }).join(',');
    const uRes = await env.DB.prepare(
      'SELECT id, username FROM users WHERE id IN (' + placeholders + ')'
    ).bind(...userIds).all();
    (uRes.results || []).forEach(function(u) { userMap[u.id] = u.username; });
  }

  return {
    score: agg ? (agg.score || 0) : 0,
    count: agg ? (agg.count || 0) : 0,
    raters: rows.map(function(r) {
      return {
        userId: r.user_id,
        username: userMap[r.user_id] || null,
        rating: r.rating,
        updatedAt: r.updated_at
      };
    })
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  if (!isValidPath(path)) return json({ error: '路径不合法' }, 400);
  const fullPath = '/' + path;

  try {
    const data = await loadRatings(env, fullPath);

    // myRating 语义：
    //   null  从未评分
    //   1     评了 +1
    //   0     评了 0（✕）
    //  -1     评了 -1
    let myRating = null;
    const user = await getUserFromRequest(request, env);
    if (user) {
      const mine = await env.DB.prepare(
        'SELECT rating FROM page_ratings WHERE path = ? AND user_id = ?'
      ).bind(fullPath, user.id).first();
      myRating = mine ? mine.rating : null;
    }

    return json({
      score: data.score,
      count: data.count,
      myRating: myRating,
      raters: data.raters
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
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

  const path = (body.path || '').trim().replace(/^\//, '');
  if (!isValidPath(path)) return json({ error: '路径不合法' }, 400);
  const fullPath = '/' + path;

  // rating 取值：
  //   null / undefined   取消评分（删除记录）
  //   1 / 0 / -1         设置评分（0 是有效评分，不是取消）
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
      await env.DB.prepare(
        'DELETE FROM page_ratings WHERE path = ? AND user_id = ?'
      ).bind(fullPath, user.id).run();
    } else {
      const now = Date.now();

      // 仅"首次评分"发送通知
      const existing = await env.DB.prepare(
        'SELECT rating FROM page_ratings WHERE path = ? AND user_id = ?'
      ).bind(fullPath, user.id).first();

      await env.DB.prepare(
        'INSERT INTO page_ratings (path, user_id, rating, created_at, updated_at) ' +
        'VALUES (?, ?, ?, ?, ?) ' +
        'ON CONFLICT(path, user_id) DO UPDATE SET rating = excluded.rating, updated_at = excluded.updated_at'
      ).bind(fullPath, user.id, rating, now, now).run();

      // 通知条件：首次评分，且评分非中性（0）。
      // 评 0 是"表态但无倾向"，不应惊动作者。
      if (!existing && (rating === 1 || rating === -1)) {
        try {
          const page = await getPage(env, path);
          if (page && page.authorId != null && page.authorId !== user.id) {
            const prefs = await env.DB.prepare(
              'SELECT notify_like FROM users WHERE id = ?'
            ).bind(page.authorId).first();
            const silent = prefs && prefs.notify_like === 0;

            const scoreStr = rating > 0 ? '+1' : '-1';
            const pageUrl = '/' + path.replace(/^\//, '');
            const msg =
              '给「' + (page.title || path) + '」评了 ' + scoreStr +
              '\n\n查看：' + pageUrl;
            context.waitUntil(sendMessage(env, page.authorId, msg, {
              id: user.id,
              username: user.username
            }, silent));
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
      raters: data.raters
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}