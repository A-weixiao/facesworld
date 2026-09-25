// ==============================================================
// functions/api/page-ratings.js
// GET  /api/page-ratings?path=/xxx.html   读取页面评分
// POST /api/page-ratings  { path, rating } 提交评分
//   rating: 1 → +1，-1 → -1，0 → 取消
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';

function isValidPath(p) {
  return /^(drafts\/)?[a-zA-Z0-9_\-\.]+\.html?$/.test(p);
}

async function loadRatings(env, fullPath) {
  const agg = await env.DB.prepare(
    'SELECT COALESCE(SUM(rating), 0) AS score, COUNT(*) AS count FROM page_ratings WHERE path = ?'
  ).bind(fullPath).first();

  const res = await env.DB.prepare(
    'SELECT user_id, rating, updated_at FROM page_ratings WHERE path = ? ORDER BY updated_at DESC'
  ).bind(fullPath).all();

  const rows = res.results || [];
  const userIds = rows.map(function (r) { return r.user_id; });

  var userMap = {};
  if (userIds.length) {
    const placeholders = userIds.map(function () { return '?'; }).join(',');
    const uRes = await env.DB.prepare(
      'SELECT id, username FROM users WHERE id IN (' + placeholders + ')'
    ).bind(...userIds).all();
    (uRes.results || []).forEach(function (u) { userMap[u.id] = u.username; });
  }

  return {
    score: agg ? (agg.score || 0) : 0,
    count: agg ? (agg.count || 0) : 0,
    raters: rows.map(function (r) {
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

    var myRating = 0;
    const user = await getUserFromRequest(request, env);
    if (user) {
      const mine = await env.DB.prepare(
        'SELECT rating FROM page_ratings WHERE path = ? AND user_id = ?'
      ).bind(fullPath, user.id).first();
      myRating = mine ? mine.rating : 0;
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
  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const path = (body.path || '').trim().replace(/^\//, '');
  if (!isValidPath(path)) return json({ error: '路径不合法' }, 400);
  const fullPath = '/' + path;

  const rating = Number(body.rating);
  if (rating !== 1 && rating !== -1 && rating !== 0) {
    return json({ error: '评分只能是 +1、-1 或取消' }, 400);
  }

  try {
    if (rating === 0) {
      await env.DB.prepare(
        'DELETE FROM page_ratings WHERE path = ? AND user_id = ?'
      ).bind(fullPath, user.id).run();
    } else {
      const now = Date.now();
      await env.DB.prepare(
        'INSERT INTO page_ratings (path, user_id, rating, created_at, updated_at) ' +
        'VALUES (?, ?, ?, ?, ?) ' +
        'ON CONFLICT(path, user_id) DO UPDATE SET rating = excluded.rating, updated_at = excluded.updated_at'
      ).bind(fullPath, user.id, rating, now, now).run();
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