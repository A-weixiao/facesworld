// ==============================================================
// functions/api/roles.js
// GET /api/roles
// 返回全站角色映射（用户 id、用户名、头像、站长/管理员/旧站长列表）
// 用 Cache API 缓存 60 秒
// ==============================================================

import { json } from '../_lib/auth.js';

const CACHE_TTL = 10;
// ⚠️ 角色变更后最长 10 秒才全站生效（Cache API TTL）。
//    从 60 秒降到 10 秒 —— D1 单次查询成本可接受，换来更快的权限生效。

export async function onRequestGet(context) {
  const { request, env } = context;

  const cache = caches.default;
  const cacheKey = new Request(new URL('/api/roles', request.url).toString(), {
    method: 'GET'
  });

  try {
    const cached = await cache.match(cacheKey);
    if (cached) {
      const body = await cached.text();
      return new Response(body, {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'private, max-age=' + CACHE_TTL,
          'X-Cache': 'HIT'
        }
      });
    }
  } catch (e) {
    console.warn('[api/roles] cache.match 失败:', e.message);
  }

  // ---- 默认空结构 ----
  var roles = {
    activeUserIds:    [],
    activeUsernames:  [],
    usernamesById:    {},
    avatars:          {},
    owners:           [],
    admins:           [],
    formerOwners:     [],
    avatarsById:      {},
    ownersById:       [],
    adminsById:       [],
    formerOwnersById: []
  };

  try {
    const all = await env.DB.prepare(
      'SELECT id, username, avatar_url, is_owner, is_admin, former_owner FROM users'
    ).all();

    const users = all.results || [];

    //  局部变量（不是对象属性）——必须重新声明
    var activeUserIds    = [];
    var activeUsernames  = [];
    var usernamesById    = {};
    var avatars          = {};
    var avatarsById      = {};
    var owners           = [];
    var ownersById       = [];
    var admins           = [];
    var adminsById       = [];
    var formerOwners     = [];
    var formerOwnersById = [];

    users.forEach(function(u) {
      activeUserIds.push(u.id);
      activeUsernames.push(u.username);
      usernamesById[u.id] = u.username;

      if (u.avatar_url) {
        avatars[u.username] = u.avatar_url;
        avatarsById[u.id]   = u.avatar_url;
      }

      if (u.is_owner) {
        owners.push(u.username);
        ownersById.push(u.id);
      } else if (u.former_owner) {
        formerOwners.push(u.username);
        formerOwnersById.push(u.id);       //  只 push id，不 push username
      } else if (u.is_admin) {
        admins.push(u.username);
        adminsById.push(u.id);
      }
    });

    roles = {
      activeUserIds:    activeUserIds,
      activeUsernames:  activeUsernames,
      usernamesById:    usernamesById,
      avatars:          avatars,
      owners:           owners,
      admins:           admins,
      formerOwners:     formerOwners,
      avatarsById:      avatarsById,
      ownersById:       ownersById,
      adminsById:       adminsById,
      formerOwnersById: formerOwnersById
    };
  } catch (e) {
    // 保持默认空结构
  }

  const body = JSON.stringify({ roles: roles });
  const response = new Response(body, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, max-age=' + CACHE_TTL,
      'X-Cache': 'MISS'
    }
  });

  try {
    context.waitUntil(cache.put(cacheKey, response.clone()));
  } catch (e) {
    console.warn('[api/roles] cache.put 失败:', e.message);
  }

  return response;
}