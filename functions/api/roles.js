// ==============================================================
// functions/api/roles.js
// GET /api/roles
// 返回全站角色映射（用户 id、用户名、头像、站长/管理员/旧站长列表）
// 用 Cache API 缓存 60 秒，避免每次请求都全表扫描
// ==============================================================

import { json } from '../_lib/auth.js';

const CACHE_TTL = 60;  // 秒

export async function onRequestGet(context) {
  const { request, env } = context;

  // ---- 尝试从缓存读 ----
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
          'X-Cache': 'HIT'
        }
      });
    }
  } catch (e) {
    // 缓存读失败 —— 忽略，走 DB
  }

  // ---- 全表查询 ----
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
    var avatarsById = {};
    var ownersById = [];
    var adminsById = [];
    var formerOwnersById = [];

    users.forEach(function(u) {
      activeUserIds.push(u.id);
      activeUsernames.push(u.username);
      if (u.avatar_url) {
        avatars[u.username] = u.avatar_url;
        avatarsById[u.id] = u.avatar_url;    // ★
      }
      if (u.is_owner) {
        owners.push(u.username);
        ownersById.push(u.id);                // ★
      } else if (u.former_owner) {
        formerOwnersById.push(u.username);
        formerOwnersById.push(u.id);          // ★
      } else if (u.is_admin) {
        admins.push(u.username);
        adminsById.push(u.id);                // ★
      }
    });

    roles = {
      activeUserIds: activeUserIds,
      activeUsernames: activeUsernames,
      avatars: avatars,
      owners: owners,
      admins: admins,
      formerOwners: formerOwners,
      // ★ 按 ID 索引的版本，用于评论渲染
      avatarsById:  avatarsById,
      ownersById:   ownersById,
      adminsById:   adminsById,
      formerOwnersById: formerOwnersById
    };
  } catch (e) {
    // 保持空值
  }

  const body = JSON.stringify({ roles: roles });
  const response = new Response(body, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=' + CACHE_TTL,
      'X-Cache': 'MISS'
    }
  });

  // ---- 写入缓存（异步，不阻塞响应）----
  try {
    context.waitUntil(cache.put(cacheKey, response.clone()));
  } catch (e) {
    // 缓存写失败 —— 忽略
  }

  return response;
}