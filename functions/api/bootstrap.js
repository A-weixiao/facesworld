// ==============================================================
// functions/api/bootstrap.js
// GET /api/bootstrap
// 一次返回当前用户 + 所有角色 + 头像映射
// 替代原来的 /api/me 和 /api/roles
// ==============================================================

import { json, getUserFromRequest } from '../_lib/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  // ---- 当前用户 ----
  let userInfo = null;
  try {
    const user = await getUserFromRequest(request, env);
    if (user) {
      const row = await env.DB.prepare(
        'SELECT id, username, bio, bio_css, avatar_url, is_admin, is_owner, former_owner, created_at FROM users WHERE id = ?'
      ).bind(user.id).first();
      if (row) {
        userInfo = {
          id: row.id,
          username: row.username,
          bio: row.bio || '啥也木有',
          bio_css: row.bio_css || '',
          avatar_url: row.avatar_url,
          is_admin: !!row.is_admin,
          is_owner: !!row.is_owner,
          former_owner: !!row.former_owner,
          created_at: row.created_at
        };
      }
    }
  } catch (e) {
    // 保持 null
  }

  // ---- 所有用户 + 角色 ----
  var roles = {
    activeUserIds: [],
    activeUsernames: [],
    avatars: {},
    owners: [],
    admins: [],
    formerOwners: []
  };

  try {
    const all = await env.DB.prepare(
      'SELECT id, username, avatar_url, is_owner, is_admin, former_owner FROM users'
    ).all();

    const users = all.results || [];

    var avatars = {};
    var activeUserIds = [];
    var activeUsernames = [];
    var owners = [];
    var admins = [];
    var formerOwners = [];

    users.forEach(function(u) {
      activeUserIds.push(u.id);
      activeUsernames.push(u.username);
      if (u.avatar_url) avatars[u.username] = u.avatar_url;
      if (u.is_owner) owners.push(u.username);
      else if (u.former_owner) formerOwners.push(u.username);
      else if (u.is_admin) admins.push(u.username);
    });

    roles = {
      activeUserIds: activeUserIds,
      activeUsernames: activeUsernames,
      avatars: avatars,
      owners: owners,
      admins: admins,
      formerOwners: formerOwners
    };
  } catch (e) {
    // 保持空值
  }

  return json({ user: userInfo, roles: roles });
}