// GET /api/users-list —— 全站用户公开信息
// Cache 60 秒

import { cachedJson } from '../_lib/cache.js';

const CACHE_TTL = 60;

export async function onRequestGet(context) {
  const { env } = context;

  return cachedJson(context, '/api/users-list', CACHE_TTL, async () => {
    const res = await env.DB.prepare(
      'SELECT id, username, bio, avatar_url, is_owner, is_admin, former_owner, created_at ' +
      'FROM users ORDER BY created_at DESC'
    ).all();

    const users = (res.results || []).map(function(u) {
      return {
        id: u.id,
        username: u.username,
        bio: u.bio || '',
        avatar_url: u.avatar_url || null,
        is_owner: !!u.is_owner,
        is_admin: !!u.is_admin,
        former_owner: !!u.former_owner,
        created_at: u.created_at || ''
      };
    });
    return { users };
  });
}