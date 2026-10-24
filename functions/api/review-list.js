// GET /api/review-list —— 待审核项汇总（草稿 / 图片 / 标签 / 举报）
// 权限：仅管理员 / 站长

import { json, requireModerator } from '../_lib/auth.js';
import { listDrafts } from '../_lib/drafts.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const r = await requireModerator(request, env);
  if (r.error) return r.error;

  try {
    // 草稿审核
    //
    // draft_reviews 表仅存路径与作者，标题与标签存于 drafts 表。此处先
    // 拉取待审记录，再一次性查出对应标题，避免逐条查询。
    let drafts = [];
    try {
      const rows = await env.DB.prepare(
        'SELECT draft_path, author_id, created_at FROM draft_reviews ' +
        'WHERE status = ? ORDER BY created_at DESC LIMIT 200'
      ).bind('pending').all();

      const allDrafts = await listDrafts(env);
      const titleMap = {};
      allDrafts.forEach(function(d) {
        titleMap[d.path] = d.title || d.path;
      });

      const authorIds = (rows.results || []).map(function(r) { return r.author_id; });
      const authorMap = {};
      if (authorIds.length) {
        const ph = authorIds.map(function() { return '?'; }).join(',');
        const stmt = env.DB.prepare(
          'SELECT id, username FROM users WHERE id IN (' + ph + ')'
        );
        const uRes = await stmt.bind(...authorIds).all();
        (uRes.results || []).forEach(function(u) { authorMap[u.id] = u.username; });
      }

      drafts = (rows.results || []).map(function(r) {
        return {
          type: 'draft',
          path: r.draft_path,
          title: titleMap[r.draft_path] || r.draft_path,
          authorId: r.author_id,
          author: authorMap[r.author_id] || null,
          createdAt: r.created_at
        };
      });
    } catch (e) {
      console.warn('[review-list] 读草稿审核失败:', e.message);
    }

    // 图片审核
    let images = [];
    try {
      const rows = await env.DB.prepare(
        'SELECT pending_path, final_name, uploader_id, uploader_name, created_at ' +
        'FROM file_reviews WHERE status = ? ORDER BY created_at DESC LIMIT 200'
      ).bind('pending').all();

      images = (rows.results || []).map(function(r) {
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

    // 标签审核
    let tags = [];
    try {
      const rows = await env.DB.prepare(
        'SELECT id, page_path, tag, author_name, created_at ' +
        "FROM tag_reviews WHERE status = 'pending' ORDER BY created_at DESC LIMIT 200"
      ).all();
      tags = (rows.results || []).map(function (r) {
        return {
          id: r.id,
          page_path: r.page_path,
          tag: r.tag,
          author_name: r.author_name,
          created_at: r.created_at
        };
      });
    } catch (e) {
      console.warn('[review-list] 读标签审核失败:', e.message);
    }

    // 下载资源审核
    let downloads = [];
    try {
      const rows = await env.DB.prepare(
        "SELECT id, name, version, plugin_type, created_at FROM downloads WHERE status = 'pending' ORDER BY created_at DESC LIMIT 200"
      ).all();
      downloads = (rows.results || []).map(function(r) {
        return {
          id: r.id,
          name: r.name,
          version: r.version,
          pluginType: r.plugin_type,
          createdAt: r.created_at
        };
      });
    } catch (e) {
      console.warn('[review-list] 读下载资源审核失败:', e.message);
    }

    // 举报
    let reports = [];
    try {
      const rRows = await env.DB.prepare(
        'SELECT id, comment_id, comment_path, reporter_name, reason, note, created_at ' +
        'FROM comment_reports WHERE status = ? ORDER BY created_at DESC LIMIT 200'
      ).bind('pending').all();
      reports = (rRows.results || []).map(function(r) {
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
      tags: tags,
      downloads: downloads,
      total: drafts.length + images.length + reports.length + tags.length + downloads.length
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}