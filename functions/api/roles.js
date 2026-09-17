// ==============================================================
// functions/api/roles.js
// GET /api/roles
// 返回站长 / 管理员 / 旧站长 / 已注销用户 的用户名列表
// ==============================================================

import { json } from '../_lib/auth.js';

export async function onRequestGet(context) {
  const { env } = context;

  try {
    const owners = await env.DB.prepare(
      'SELECT username FROM users WHERE is_owner = 1 AND is_deleted = 0'
    ).all();
    const admins = await env.DB.prepare(
      'SELECT username FROM users WHERE is_admin = 1 AND is_owner = 0 AND former_owner = 0 AND is_deleted = 0'
    ).all();
    const formerOwners = await env.DB.prepare(
      'SELECT username FROM users WHERE former_owner = 1 AND is_owner = 0 AND is_deleted = 0'
    ).all();
    const deletedUsers = await env.DB.prepare(
      'SELECT username FROM users WHERE is_deleted = 1'
    ).all();

    return json({
      owners: (owners.results || []).map(r => r.username),
      admins: (admins.results || []).map(r => r.username),
      formerOwners: (formerOwners.results || []).map(r => r.username),
      deletedUsers: (deletedUsers.results || []).map(r => r.username)
    });
  } catch (e) {
    return json({ owners: [], admins: [], formerOwners: [], deletedUsers: [] });
  }
}