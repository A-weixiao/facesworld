// GET /api/profile/users-list —— 全站用户公开信息
// 权限：公开
// Cache: 60 秒
//
// 返回所有用户的基本信息，供用户搜索页与角色展示使用。

import { cachedJson } from '../../_lib/cache.js';

const CACHE_TTL = 60;

export async function onRequestGet(context) {
  const { env } = context;

  return cachedJson(context, '/api/profile/users-list', CACHE_TTL, async () => {
    const res = await env.DB.prepare(
      'SELECT id, username, bio, avatar_url, is_owner, is_admin, former_owner, created_at, trusted ' +
        'FROM users ORDER BY created_at DESC',
    ).all();

    const users = (res.results || []).map(function (u) {
      return {
        id: u.id,
        username: u.username,
        bio: u.bio || '',
        avatar_url: u.avatar_url || null,
        is_owner: !!u.is_owner,
        is_admin: !!u.is_admin,
        former_owner: !!u.former_owner,
        // 管理页的「设为信任」按钮要显示当前状态，缺这个字段就永远显示
        // 「设为信任」——点一次成功之后看起来什么都没发生。
        trusted: !!u.trusted,
        created_at: u.created_at || '',
      };
    });
    return { users };
  });
}
