// GET /api/site-stats
// 返回首页展示的站点统计。Cache 60 秒。

import { cachedJson } from '../_lib/cache.js';

const CACHE_TTL = 60;

export async function onRequestGet(context) {
  const { env } = context;

  return cachedJson(context, '/api/site-stats', CACHE_TTL, async () => {
    const pagesRow = await env.DB.prepare('SELECT COUNT(*) AS c FROM pages').first();
    const usersRow = await env.DB.prepare('SELECT COUNT(*) AS c FROM users').first();
    const commentsRow = await env.DB.prepare('SELECT COUNT(*) AS c FROM forum_comments').first();
    const themesRow = await env.DB.prepare("SELECT COUNT(*) AS c FROM pages WHERE tags LIKE '%\"板式\"%'").first();

    return {
      pages: (pagesRow && pagesRow.c) || 0,
      users: (usersRow && usersRow.c) || 0,
      comments: (commentsRow && commentsRow.c) || 0,
      themes: (themesRow && themesRow.c) || 0
    };
  });
}