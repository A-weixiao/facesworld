// ==============================================================
// functions/api/delete-page.js
// POST /api/delete-page   body: { path }
//
//  支持两种路径：
//    · /xxx.html 或 xxx.html    → 删除正式页面（仅站长）
//    · drafts/xxx.html          → 删除草稿（作者本人或站长）
//
//  正式页面删除：HTML + pages 表 + 评论 + 点赞 + 评分 + list-names
//  草稿删除：drafts/ HTML 文件 + drafts 表 + 镜像
// ==============================================================

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';
import {
  getInstallationToken, getFileMeta, deleteFile, safeUpdate
} from '../_lib/github.js';
import { getPage, deletePage, scheduleMirror } from '../_lib/pages.js';
import { getDraft, deleteDraft, scheduleDraftsMirror } from '../_lib/drafts.js';

const NAMES_FILE = 'list-names.json';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const rawPath = (body.path || '').trim().replace(/^\//, '');

  // ---- 路径格式校验 ----
  const isDraft = /^drafts\/[a-z0-9-]+\.html?$/i.test(rawPath);
  const isPage = /^[a-zA-Z0-9_\-\.]+\.html?$/i.test(rawPath);

  if (!isDraft && !isPage) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    // ============================================================
    //  删除草稿
    // ============================================================
    if (isDraft) {
      const record = await getDraft(env, rawPath);
      if (!record) return json({ error: '找不到该草稿' }, 404);

      //  权限：作者本人 或 站长
      if (record.authorId == null) {
        return json({ error: '此草稿缺少 authorId，无法验证作者身份' }, 400);
      }
      const isAuthor = record.authorId === user.id;
      const isOwner = user.is_owner === true;
      if (!isAuthor && !isOwner) {
        return json({ error: '只有草稿作者或站长可以删除' }, 403);
      }

      //  删 GitHub 上的草稿文件
      const fileMeta = await getFileMeta(token, rawPath);
      if (fileMeta) {
        await deleteFile(
          token,
          rawPath,
          'Delete draft: ' + rawPath + ' (by ' + user.username + ')',
          fileMeta.sha
        );
      }

      //  删 D1 记录
      await deleteDraft(env, rawPath);

      //  清 draft_reviews 里的记录（如果有）
      try {
        await env.DB.prepare('DELETE FROM draft_reviews WHERE draft_path = ?')
          .bind(rawPath).run();
      } catch (e) {
        console.warn('[delete-page] 清 draft_reviews 失败:', e.message);
      }

      //  异步镜像
      scheduleDraftsMirror(token, env, context);

      return json({ success: true, deleted: rawPath, type: 'draft' });
    }

    // ============================================================
    //  删除正式页面 —— 仅站长
    // ============================================================
    if (!user.is_owner) {
      return json({ error: '只有站长可以删除页面' }, 403);
    }

    const pagePath = rawPath;
    const record = await getPage(env, pagePath);
    if (!record) return json({ error: '找不到该页面记录' }, 404);

    //  删 HTML 文件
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
      env.DB.prepare(
        'DELETE FROM forum_likes WHERE comment_id IN (' +
        '  SELECT id FROM forum_comments WHERE path = ?' +
        ')'
      ).bind(fullPath),
      env.DB.prepare('DELETE FROM forum_comments WHERE path = ?').bind(fullPath),
      env.DB.prepare('DELETE FROM page_ratings WHERE path = ?').bind(fullPath)
    ]);

    //  清 list-names.json
    try {
      await safeUpdate(
        token,
        NAMES_FILE,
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

    //  异步镜像
    scheduleMirror(token, env, context);

    //  异步重算反链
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

    return json({ success: true, deleted: pagePath, type: 'page' });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}