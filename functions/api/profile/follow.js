// GET  /api/profile/follow?targetId=123   查询关注状态与关注计数
// POST /api/profile/follow  { targetId, action: 'follow' | 'unfollow' }   关注或取关
// 权限：GET 公开；POST 需登录
//
// targetId 为被查看的用户 ID。
// isFollowing 表示"当前登录用户是否关注了 targetId 对应用户"。
// 未登录时 isFollowing 恒为 false，其他字段正常返回。

import { requireLogin, getUserFromRequest } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const url = new URL(request.url);
  const targetId = Number(url.searchParams.get('targetId'));
  if (!Number.isFinite(targetId) || targetId <= 0) {
    return json({ error: '用户 ID 不正确' }, 400);
  }

  const user = await getUserFromRequest(request, env);

  try {
    const target = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(targetId).first();
    if (!target) return json({ error: '用户不存在' }, 404);

    const followerCount = await env.DB.prepare(
      'SELECT COUNT(*) AS c FROM user_follows WHERE followee_id = ?',
    )
      .bind(targetId)
      .first();

    const followingCount = await env.DB.prepare(
      'SELECT COUNT(*) AS c FROM user_follows WHERE follower_id = ?',
    )
      .bind(targetId)
      .first();

    let isFollowing = false;
    if (user) {
      const row = await env.DB.prepare(
        'SELECT 1 FROM user_follows WHERE follower_id = ? AND followee_id = ?',
      )
        .bind(user.id, targetId)
        .first();
      isFollowing = !!row;
    }

    return json({
      isFollowing: isFollowing,
      followerCount: (followerCount && followerCount.c) || 0,
      followingCount: (followingCount && followingCount.c) || 0,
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

  const targetId = Number(body.targetId);
  const action = String(body.action || '').trim();

  if (!Number.isFinite(targetId) || targetId <= 0) {
    return json({ error: '用户 ID 不正确' }, 400);
  }
  if (action !== 'follow' && action !== 'unfollow') {
    return json({ error: 'action 必须是 follow 或 unfollow' }, 400);
  }
  if (targetId === user.id) {
    return json({ error: '不能关注自己' }, 400);
  }

  try {
    const target = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(targetId).first();
    if (!target) return json({ error: '用户不存在' }, 404);

    if (action === 'follow') {
      await env.DB.prepare(
        'INSERT OR IGNORE INTO user_follows (follower_id, followee_id, created_at) ' +
          'VALUES (?, ?, ?)',
      )
        .bind(user.id, targetId, Date.now())
        .run();
    } else {
      await env.DB.prepare('DELETE FROM user_follows WHERE follower_id = ? AND followee_id = ?')
        .bind(user.id, targetId)
        .run();
    }

    const followerCount = await env.DB.prepare(
      'SELECT COUNT(*) AS c FROM user_follows WHERE followee_id = ?',
    )
      .bind(targetId)
      .first();

    return json({
      success: true,
      isFollowing: action === 'follow',
      followerCount: (followerCount && followerCount.c) || 0,
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
