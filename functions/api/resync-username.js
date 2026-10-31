// POST /api/resync-username  { username }
// 权限：仅站长
// 用途：将 pages / drafts / forum_comments 中 author 字段的历史快照
//       更新为指定用户的当前用户名
//
// 正常改名流程不依赖本接口。前端渲染时以 authorId 查询 D1 获取当前
// 用户名，author 字段仅作历史快照。本接口用于历史数据清理与问题排查。

import { json, requireOwner, readJsonBody } from '../_lib/auth.js';
import { getInstallationToken } from '../_lib/github.js';
import { listPages, upsertPage } from '../_lib/pages.js';
import {
  listDrafts, upsertDraft, scheduleDraftsMirror
} from '../_lib/drafts.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireOwner(request, env);
  if (r.error) return r.error;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const username = (body.username || '').trim();
  if (!username) return json({ error: '缺少用户名' }, 400);

  const target = await env.DB.prepare(
    'SELECT id, username FROM users WHERE username = ?'
  ).bind(username).first();
  if (!target) return json({ error: '用户不存在' }, 404);

  const token = await getInstallationToken(env);
  let pagesChanged = 0;
  let draftsChanged = 0;      let title = draftPath;
      let tags = [];
      if (review) {
        try {
          const rec = await getDraft(env, draftPath);
          if (rec && rec.title) title = rec.title;
          if (rec && Array.isArray(rec.tags)) tags = rec.tags;
        } catch (e) {}
      }
      return json({
        path: draftPath,
        title,
        tags,
        status,
        authorId: review ? review.author_id : null,
        canReview,
        rejectReason: review ? review.reject_reason : null,
        decidedAt: review ? review.decided_at : null,
        type: 'draft',
        warnings: warnings
      });
  let commentsChanged = 0;

  // 同步 pages 表。author 与 coAuthors 中的 name 均需更新。
  try {
    const allPages = await listPages(env);
    for (let i = 0; i < allPages.length; i++) {
      const rec = allPages[i];
      let changed = false;
      if (rec.authorId === target.id && rec.author !== target.username) {
        rec.author = target.username;
        changed = true;
      }
      if (Array.isArray(rec.coAuthors)) {
        rec.coAuthors.forEach(function(ca) {
          if (ca && ca.id === target.id && ca.name !== target.username) {
            ca.name = target.username;
            changed = true;
          }
        });
      }
      if (changed) {
        await upsertPage(env, rec);
        pagesChanged++;
      }
    }
  } catch (e) {
    return json({ error: 'pages 同步失败：' + e.message, partial: true }, 500);
  }

  // 同步 drafts 表。变更后异步镜像 drafts.json。
  try {
    const allDrafts = await listDrafts(env);
    let draftsAny = false;
    for (let di = 0; di < allDrafts.length; di++) {
      const d = allDrafts[di];
      if (d.authorId === target.id && d.author !== target.username) {
        d.author = target.username;
        await upsertDraft(env, d);
        draftsAny = true;
        draftsChanged++;
      }
    }
    if (draftsAny) {
      scheduleDraftsMirror(token, env, context);
    }
  } catch (e) {
    console.warn('[resync] drafts 同步失败:', e.message);
  }

  // 同步 forum_comments 表。一条 UPDATE 覆盖全部记录。
  try {
    const res = await env.DB.prepare(
      'UPDATE forum_comments SET author = ? WHERE author_id = ?'
    ).bind(target.username, target.id).run();
    commentsChanged = (res.meta && res.meta.changes) || 0;
  } catch (e) {
    console.warn('[resync] comments 同步失败:', e.message);
  }

  return json({
    success: true,
    username: target.username,
    stats: {
      pagesChanged: pagesChanged,
      draftsChanged: draftsChanged,
      commentsChanged: commentsChanged
    }
  });
}