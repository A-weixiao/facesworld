// POST /api/delete-page  { path }
// /xxx 或 xxx.html    → 删除正式页面（仅站长）
// drafts/xxx          → 删除草稿（作者本人或站长）
//
// 正式页面：HTML + pages + 评论 + 点赞 + 评分 + list-names
// 草稿：drafts/ HTML 文件 + drafts 表 + 镜像

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';
import { logAction } from '../_lib/admin-log.js';
import {
  getInstallationToken, getFileMeta, deleteFile, safeUpdate
} from '../_lib/github.js';
import { getPage, deletePage, scheduleMirror } from '../_lib/pages.js';
import { getDraft, deleteDraft, scheduleDraftsMirror } from '../_lib/drafts.js';

const NAMES_FILE = 'json/list-names.json';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const rawPath = (body.path || '').trim().replace(/^\//, '');

  const isDraft = /^drafts\/(?:theme-)?[a-z0-9-]+(?:\.css)?\.html?$/i.test(rawPath);
  const isPage = /^[a-zA-Z0-9_\-\.]+\.html?$/i.test(rawPath);

  if (!isDraft && !isPage) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    // ========== 删除草稿 ==========
    if (isDraft) {
      const record = await getDraft(env, rawPath);
      if (!record) return json({ error: '找不到该草稿' }, 404);

      if (record.authorId == null) {
        return json({ error: '此草稿缺少 authorId，无法验证作者身份' }, 400);
      }
      const isAuthor = record.authorId === user.id;
      const isOwner = user.is_owner === true;
      if (!isAuthor && !isOwner) {
        return json({ error: '只有草稿作者或站长可以删除' }, 403);
      }

      const fileMeta = await getFileMeta(token, rawPath);
      if (fileMeta) {
        await deleteFile(
          token,
          rawPath,
          'Delete draft: ' + rawPath + ' (by ' + user.username + ')',
          fileMeta.sha
        );
      }

      await deleteDraft(env, rawPath);

      // 清 draft_reviews 记录（如果有）
      try {
        await env.DB.prepare('DELETE FROM draft_reviews WHERE draft_path = ?')
          .bind(rawPath).run();
      } catch (e) {
        console.warn('[delete-page] 清 draft_reviews 失败:', e.message);
      }

      // 级联清理草稿评论（防孤儿）
      try {
        const fullDraftPath = '/' + rawPath;
        // 先删 likes（引用 comment_id）
        await env.DB.prepare(
          'DELETE FROM forum_likes WHERE comment_id IN (' +
          '  SELECT id FROM forum_comments WHERE path = ?' +
          ')'
        ).bind(fullDraftPath).run();
        // 再删评论
        const cr = await env.DB.prepare(
          'DELETE FROM forum_comments WHERE path = ?'
        ).bind(fullDraftPath).run();
        const deleted = (cr.meta && cr.meta.changes) || 0;
        if (deleted > 0) {
          console.log('[delete-page] 级联删除草稿评论 ' + deleted + ' 条：' + fullDraftPath);
        }
      } catch (e) {
        console.warn('[delete-page] 清草稿评论失败:', e.message);
      }

      scheduleDraftsMirror(token, env, context);

      return json({ success: true, deleted: rawPath, type: 'draft' });
    }

    // ========== 删除正式页面 —— 仅站长 ==========
    if (!user.is_owner) {
      return json({ error: '只有站长可以删除页面' }, 403);
    }

    const pagePath = rawPath;
    const record = await getPage(env, pagePath);
    if (!record) return json({ error: '找不到该页面记录' }, 404);

    const fullPath = '/' + pagePath;

    // 先删 D1（原子级联）—— D1 失败会整体回滚，不会留下半删状态。
    // 反过来的话（先删 GitHub 文件），D1 失败会留下"记录还在、文件没了"的孤儿。
    //
    // batch 内部的顺序：
    //   1. 先删 forum_likes（引用方）再删 forum_comments（被引用方）
    //   2. 最后删 pages / page_ratings
    // SQLite 默认 FK 关闭，顺序其实无所谓；但保留"先删引用方"的写法，
    // 未来若启用 FK 约束也不需要调整。
    await env.DB.batch([
      env.DB.prepare('DELETE FROM pages WHERE path = ?').bind(fullPath),
      env.DB.prepare(
        'DELETE FROM forum_likes WHERE comment_id IN (' +
        '  SELECT id FROM forum_comments WHERE path = ?' +
        ')'
      ).bind(fullPath),
      env.DB.prepare('DELETE FROM forum_comments WHERE path = ?').bind(fullPath),
      env.DB.prepare('DELETE FROM page_ratings WHERE path = ?').bind(fullPath)
    ]);

    // D1 已成功 → 再删 GitHub 文件。
    // 这步失败会留下孤儿 HTML（无害，占点仓库空间），
    // 记一条日志以便后续手动清理。
    const fileMeta = await getFileMeta(token, pagePath);
    if (fileMeta) {
      try {
        await deleteFile(
          token,
          pagePath,
          'Delete: ' + pagePath + ' (by ' + user.username + ')',
          fileMeta.sha
        );
      } catch (e) {
        console.warn('[delete-page] GitHub 文件删除失败（D1 已删）:', pagePath, e.message);
      }
    }

    // 清 list-names.json
    try {
      await safeUpdate(
        token,
        NAMES_FILE,
        function(arr) {
          if (!Array.isArray(arr)) return arr;
          const filtered = arr.filter(function(item) {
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

    scheduleMirror(token, env, context);

    // 异步重算反链
    context.waitUntil(
      (async function() {
        try {
          const { rebuildBacklinks } = await import('../_lib/backlinks.js');
          await rebuildBacklinks(token, env);
        } catch (e) {
          console.error('[delete-page] 反链重算失败:', e.message);
        }
      })()
    );

    await logAction(env, user, {
      action: 'page_delete',
      targetType: 'page',
      targetId: pagePath,
      targetName: record.title || pagePath
    });

    return json({ success: true, deleted: pagePath, type: 'page' });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}