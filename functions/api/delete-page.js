// ==============================================================
// functions/api/delete-page.js
// POST /api/delete-page   body: { path }
// 真正删除页面（HTML + pages.json 记录）
// 只有站长可以操作
// ==============================================================

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';
import {
  getInstallationToken, getFileMeta, deleteFile, safeUpdate
} from '../_lib/github.js';
import { getPage, scheduleMirror } from '../_lib/pages.js';
import { checkRateLimit } from '../_lib/ratelimit.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const caller = await env.DB.prepare(
    'SELECT is_owner FROM users WHERE id = ?'
  ).bind(user.id).first();
  if (!caller || !caller.is_owner) {
    return json({ error: '只有站长可以删除页面' }, 403);
  }

  //  限流：按用户，1 小时 5 次
  const rl = await checkRateLimit(env, 'delacct:' + user.id, 60 * 60 * 1000, 5);
  if (!rl.ok) {
    return json({ error: '操作过于频繁，请 1 小时后再试' }, 429);
  }

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const pagePath = (body.path || '').trim().replace(/^\//, '');
  if (!pagePath || !/^[a-zA-Z0-9_\-\.]+\.html?$/.test(pagePath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    // 检查记录是否存在
    const record = await getPage(env, pagePath);
    if (!record) return json({ error: '找不到该页面记录' }, 404);

    // 删 HTML 文件
    const fileMeta = await getFileMeta(token, pagePath);
    if (fileMeta) {
      await deleteFile(
        token,
        pagePath,
        'Delete: ' + pagePath + ' (by ' + user.username + ')',
        fileMeta.sha
      );
    }

    const fullPath = '/' + pagePath;

    //  原子级联删除：pages + 评论 + 点赞 + 评分
    await env.DB.batch([
      env.DB.prepare('DELETE FROM pages WHERE path = ?').bind(fullPath),

      // 先删评论的点赞（子查询），再删评论
      env.DB.prepare(
        'DELETE FROM forum_likes WHERE comment_id IN (' +
        '  SELECT id FROM forum_comments WHERE path = ?' +
        ')'
      ).bind(fullPath),
      env.DB.prepare('DELETE FROM forum_comments WHERE path = ?').bind(fullPath),

      env.DB.prepare('DELETE FROM page_ratings WHERE path = ?').bind(fullPath)
    ]);

    // 清 list-names.json 里的条目
    try {
      await safeUpdate(
        token,
        'list-names.json',
        function(arr) {
          if (!Array.isArray(arr)) return arr;
          var filtered = arr.filter(function (item) {
            return !(item && item.path === fullPath);
          });
          if (filtered.length === arr.length) return null;
          return formatJsonArray(filtered);
        },
        'Remove list-name for deleted page: ' + pagePath
      );
    } catch (e) {
      console.warn('[delete-page] list-names.json 清理失败:', e.message);
    }

    // 异步镜像回 pages.json
    scheduleMirror(token, env, context);

    // 异步重算反链（清掉指向这个页面的反链条目）
    context.waitUntil(
      (async function () {
        try {
          const { rebuildBacklinks } = await import('../_lib/backlinks.js');
          await rebuildBacklinks(token, env);
        } catch (e) {
          console.error('[delete-page] 反链重算失败:', e.message);
        }
      })()
    );

    return json({ success: true, deleted: pagePath });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}