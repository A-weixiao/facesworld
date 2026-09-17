// ==============================================================
// functions/api/roles.js
// GET /api/roles
// 返回所有活跃用户（id + username），以及站长/管理员/旧站长列表
// 前端用 activeUserIds 判断页面作者是否已注销
// ==============================================================

import { json } from '../_lib/auth.js';

export async function onRequestGet(context) {
  const { env } = context;

  try {
    const allUsers = await env.DB.prepare(
      'SELECT id, username, avatar_url FROM users'
    ).all();

    const owners = await env.DB.prepare(
      'SELECT username FROM users WHERE is_owner = 1'
    ).all();
    const admins = await env.DB.prepare(
      'SELECT username FROM users WHERE is_admin = 1 AND is_owner = 0 AND former_owner = 0'
    ).all();
    const formerOwners = await env.DB.prepare(
      'SELECT username FROM users WHERE former_owner = 1 AND is_owner = 0'
    ).all();

    const users = allUsers.results || [];

    // 用户名 → 头像 URL 映射（没头像的值为 null）
    var avatars = {};
    users.forEach(function(u) {
      if (u.avatar_url) avatars[u.username] = u.avatar_url;
    });

    return json({
      activeUserIds: users.map(function(u) { return u.id; }),
      activeUsernames: users.map(function(u) { return u.username; }),
      avatars: avatars,
      owners: (owners.results || []).map(function(r) { return r.username; }),
      admins: (admins.results || []).map(function(r) { return r.username; }),
      formerOwners: (formerOwners.results || []).map(function(r) { return r.username; })
    });
  } catch (e) {
    return json({
      activeUserIds: [],
      activeUsernames: [],
      avatars: {},
      owners: [],
      admins: [],
      formerOwners: []
    });
  }
}