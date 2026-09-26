// ==============================================================
// functions/api/review-list.js
// GET /api/review-list
// 列出所有待审核项（草稿 + 图片）
// 仅管理员 / 站长可见
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken, getFileRaw } from '../_lib/github.js';

const DRAFTS_FILE = 'drafts.json';

export async function onRequestGet(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const isOwner = user.is_owner === true;
  const isAdmin = user.is_admin === true;
  if (!isOwner && !isAdmin) {
    return json({ error: '只有管理员或站长可以查看审核列表' }, 403);
  }

  try {
    // ---- 草稿审核 ----
    var drafts = [];
    try {
      const rows = await env.DB.prepare(
        'SELECT draft_path, author_id, created_at FROM draft_reviews ' +
        'WHERE status = ? ORDER BY created_at DESC LIMIT 200'
      ).bind('pending').all();

      //  拿标题 + 作者名
      var titleMap = {};
      var token = await getInstallationToken(env);
      const raw = await getFileRaw(token, DRAFTS_FILE);
      if (raw) {
        try {
          var list = JSON.parse(raw);
          if (Array.isArray(list)) {
            list.forEach(function (d) {
              if (d && d.path) titleMap[d.path] = d.title || d.path;
            });
          }
        } catch (e) {}
      }

      //  拿作者名
      var authorIds = (rows.results || []).map(function (r) { return r.author_id; });
      var authorMap = {};
      if (authorIds.length) {
        var ph = authorIds.map(function () { return '?'; }).join(',');
        var stmt = env.DB.prepare(
          'SELECT id, username FROM users WHERE id IN (' + ph + ')'
        );
        var uRes = await stmt.bind(...authorIds).all();
        (uRes.results || []).forEach(function (u) { authorMap[u.id] = u.username; });
      }

      drafts = (rows.results || []).map(function (r) {
        return {
          type: 'draft',
          path: r.draft_path,
          title: titleMap[r.draft_path] || r.draft_path,
          authorId: r.author_id,
          author: authorMap[r.author_id] || null,
          createdAt: r.created_at,
          //  作者是站长？
          isOwnerDraft: false
        };
      });
    } catch (e) {
      console.warn('[review-list] 读草稿审核失败:', e.message);
    }

    // ---- 图片审核 ----
    var images = [];
    try {
      const rows = await env.DB.prepare(
        'SELECT pending_path, final_name, uploader_id, uploader_name, created_at ' +
        'FROM file_reviews WHERE status = ? ORDER BY created_at DESC LIMIT 200'
      ).bind('pending').all();

      images = (rows.results || []).map(function (r) {
        return {
          type: 'image',
          path: r.pending_path,
          title: r.final_name,
          authorId: r.uploader_id,
          author: r.uploader_name,
          createdAt: r.created_at,
          url: '/' + r.pending_path
        };
      });
    } catch (e) {
      console.warn('[review-list] 读图片审核失败:', e.message);
    }

    // ---- 举报 ----
    var reports = [];
    try {
      const rRows = await env.DB.prepare(
        'SELECT id, comment_id, comment_path, reporter_name, reason, note, created_at ' +
        'FROM comment_reports WHERE status = ? ORDER BY created_at DESC LIMIT 200'
      ).bind('pending').all();
      reports = (rRows.results || []).map(function (r) {
        return {
          id: r.id,
          commentId: r.comment_id,
          path: r.comment_path,
          reporter: r.reporter_name,
          reason: r.reason,
          note: r.note,
          createdAt: r.created_at
        };
      });
    } catch (e) {
      console.warn('[review-list] 读举报失败:', e.message);
    }

    return json({
      drafts: drafts,
      images: images,
      reports: reports,
      total: drafts.length + images.length + reports.length
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}