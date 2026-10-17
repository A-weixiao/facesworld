// GET /api/roles —— 全站角色映射（id、用户名、头像、站长/管理员/旧站长列表）
// Cache 10 秒。角色变更后最长 10 秒全站生效

import { cachedJson } from '../_lib/cache.js';

const CACHE_TTL = 10;

export async function onRequestGet(context) {
  const { env } = context;

  return cachedJson(context, '/api/roles', CACHE_TTL, async () => {
    let roles = {
      activeUserIds: [], activeUsernames: [], usernamesById: {}, avatars: {},
      owners: [], admins: [], formerOwners: [],
      avatarsById: {}, ownersById: [], adminsById: [], formerOwnersById: []
    };

    try {
      const all = await env.DB.prepare(
        'SELECT id, username, avatar_url, is_owner, is_admin, former_owner FROM users'
      ).all();

      const users = all.results || [];
      users.forEach(function(u) {
        roles.activeUserIds.push(u.id);
        roles.activeUsernames.push(u.username);
        roles.usernamesById[u.id] = u.username;
        if (u.avatar_url) {
          roles.avatars[u.username] = u.avatar_url;
          roles.avatarsById[u.id] = u.avatar_url;
        }
        if (u.is_owner) {
          roles.owners.push(u.username); roles.ownersById.push(u.id);
        } else if (u.former_owner) {
          roles.formerOwners.push(u.username); roles.formerOwnersById.push(u.id);
        } else if (u.is_admin) {
          roles.admins.push(u.username); roles.adminsById.push(u.id);
        }
      });
    } catch (e) {}

    return { roles };
  }, { cacheControl: 'private' });
}