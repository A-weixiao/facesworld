import { json, getUserFromRequest } from '../_lib/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);
  if (!user) return json({ user: null });

  const row = await env.DB.prepare(
    'SELECT id, username, bio, avatar_url, is_admin, is_owner, former_owner, created_at FROM users WHERE id = ?'
  ).bind(user.id).first();

  if (!row) return json({ user: null });

  return json({
    user: {
      id: row.id,
      username: row.username,
      bio: row.bio || '啥也木有',
      avatar_url: row.avatar_url,
      is_admin: !!row.is_admin,
      is_owner: !!row.is_owner,
      former_owner: !!row.former_owner,
      created_at: row.created_at
    }
  });
}