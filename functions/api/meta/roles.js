// GET /api/meta/roles —— 全站角色映射
// 权限：公开
// Cache: 10 秒，private
//
// 返回 id、用户名、头像，以及站长、管理员、旧站长列表。角色变更后
// 最长 10 秒内全站生效。

import { cachedJson } from '../../_lib/cache.js';

const CACHE_TTL = 10;

export async function onRequestGet(context) {
  const { env } = context;

  return cachedJson(
    context,
    '/api/meta/roles',
    CACHE_TTL,
    async () => {
      const roles = {
        activeUserIds: [],
        activeUsernames: [],
        usernamesById: {},
        // 用户名 → UID。用户主页链接统一用 UID（用户名可变，原号主
        // 注销后可能被他人占用），前端渲染 @ 提及与作者链接需要这张表。
        idsByUsername: {},
        avatars: {},
        owners: [],
        admins: [],
        formerOwners: [],
        avatarsById: {},
        ownersById: [],
        adminsById: [],
        formerOwnersById: [],
      };

      try {
        const all = await env.DB.prepare(
          'SELECT id, username, avatar_url, is_owner, is_admin, former_owner FROM users',
        ).all();

        // 角色优先级：站长 > 旧站长 > 管理员。三者互斥，每个用户
        // 最多进入一个角色列表。
        const users = all.results || [];
        users.forEach(function (u) {
          roles.activeUserIds.push(u.id);
          roles.activeUsernames.push(u.username);
          roles.usernamesById[u.id] = u.username;
          roles.idsByUsername[u.username] = u.id;
          if (u.avatar_url) {
            roles.avatars[u.username] = u.avatar_url;
            roles.avatarsById[u.id] = u.avatar_url;
          }
          if (u.is_owner) {
            roles.owners.push(u.username);
            roles.ownersById.push(u.id);
          } else if (u.former_owner) {
            roles.formerOwners.push(u.username);
            roles.formerOwnersById.push(u.id);
          } else if (u.is_admin) {
            roles.admins.push(u.username);
            roles.adminsById.push(u.id);
          }
        });
      } catch (e) {
        // 读库失败必须抛出去，不能返回一个"空角色表"。
        //
        // 原实现是空 catch：DB 挂掉时这个端点照样 200，只是所有列表都是空的。
        // 前端的 account.js 拿到它之后会认为"站内没有站长、没有管理员"，
        // 于是角色标签消失、作者链接从 /users/<uid> 退化成用户名、
        // 被封禁用户的"de-registered"判断也全部走偏。
        //
        // 报错让 cachedJson 返回 500，前端的 rolesLoadFailed 会被置上，
        // 各处的降级分支这时才是对的（它们专门处理"角色加载失败"）。
        throw e;
      }

      return { roles };
    },
    { cacheControl: 'private' },
  );
}
