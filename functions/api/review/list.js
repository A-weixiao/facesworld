// GET /api/review/list —— 待审核项汇总（草稿 / 图片 / 标签 / 举报）
// 权限：仅管理员 / 站长

import { requireModerator } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { listDrafts } from '../../_lib/drafts.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const r = await requireModerator(request, env);
  if (r.error) return r.error;

  const url = new URL(request.url);
  const type = url.searchParams.get('type');

  try {
    let drafts = [],
      images = [],
      tags = [],
      downloads = [],
      reports = [],
      alts = [];

    // 草稿
    if (!type || type === 'draft') {
      const rows = await env.DB.prepare(
        'SELECT draft_path, author_id, created_at FROM draft_reviews WHERE status = ? ORDER BY created_at DESC LIMIT 200',
      )
        .bind('pending')
        .all();
      const allDrafts = await listDrafts(env);
      const titleMap = {};
      allDrafts.forEach((d) => (titleMap[d.path] = d.title || d.path));

      const authorIds = (rows.results || []).map((r) => r.author_id);
      const authorMap = {};
      if (authorIds.length) {
        const ph = authorIds.map(() => '?').join(',');
        const uRes = await env.DB.prepare(`SELECT id, username FROM users WHERE id IN (${ph})`)
          .bind(...authorIds)
          .all();
        (uRes.results || []).forEach((u) => (authorMap[u.id] = u.username));
      }

      drafts = (rows.results || []).map((r) => ({
        type: 'draft',
        path: r.draft_path,
        title: titleMap[r.draft_path] || r.draft_path,
        authorId: r.author_id,
        author: authorMap[r.author_id] || null,
        createdAt: r.created_at,
      }));
    }

    // 图片
    if (!type || type === 'image') {
      const rows = await env.DB.prepare(
        'SELECT pending_path, final_name, uploader_id, uploader_name, created_at FROM file_reviews WHERE status = ? ORDER BY created_at DESC LIMIT 200',
      )
        .bind('pending')
        .all();
      images = (rows.results || []).map((r) => ({
        type: 'image',
        path: r.pending_path,
        title: r.final_name,
        authorId: r.uploader_id,
        author: r.uploader_name,
        createdAt: r.created_at,
      }));
    }

    // 标签
    if (!type || type === 'tag') {
      const rows = await env.DB.prepare(
        "SELECT id, page_path, tag, author_name, created_at FROM tag_reviews WHERE status = 'pending' ORDER BY created_at DESC LIMIT 200",
      ).all();
      tags = (rows.results || []).map((r) => ({
        id: r.id,
        page_path: r.page_path,
        tag: r.tag,
        author_name: r.author_name,
        created_at: r.created_at,
      }));
    }

    // 下载资源
    if (!type || type === 'download') {
      const rows = await env.DB.prepare(
        "SELECT id, name, version, plugin_type, created_at FROM downloads WHERE status = 'pending' ORDER BY created_at DESC LIMIT 200",
      ).all();
      downloads = (rows.results || []).map((r) => ({
        id: r.id,
        name: r.name,
        version: r.version,
        pluginType: r.plugin_type,
        createdAt: r.created_at,
      }));
    }

    // 举报
    if (!type || type === 'report') {
      const rRows = await env.DB.prepare(
        'SELECT ' +
          '  r.id, r.comment_id, r.comment_path, r.reporter_name, r.reason, r.note, r.created_at, ' +
          '  r.comment_author_name, ' +
          '  c.content AS comment_content, c.author AS comment_author ' +
          'FROM comment_reports r ' +
          'LEFT JOIN forum_comments c ON r.comment_id = c.id ' +
          'WHERE r.status = ? ORDER BY r.created_at DESC LIMIT 200',
      )
        .bind('pending')
        .all();

      reports = (rRows.results || []).map((r) => ({
        id: r.id,
        commentId: r.comment_id,
        path: r.comment_path,
        reporter: r.reporter_name,
        reason: r.reason,
        note: r.note,
        createdAt: r.created_at,
        // 优先用 forum_comments 里的内容，如果评论被删了，用快照里的作者名
        commentAuthor: r.comment_author || r.comment_author_name || '未知',
        commentContent: r.comment_content || '（评论已被删除）',
      }));
    }

    // 小号线索
    if (!type || type === 'alt') {
      const aRows = await env.DB.prepare(
        "SELECT id, user_a_id, user_a_name, user_b_id, user_b_name, created_at FROM alt_accounts WHERE status = 'pending' ORDER BY created_at DESC LIMIT 100",
      ).all();
      alts = aRows.results || [];
    }

    return json({
      drafts,
      images,
      reports,
      tags,
      downloads,
      alts,
      total:
        drafts.length +
        images.length +
        reports.length +
        tags.length +
        downloads.length +
        alts.length,
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
