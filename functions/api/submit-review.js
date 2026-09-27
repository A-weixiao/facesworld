// ==============================================================
// functions/api/submit-review.js
// POST /api/submit-review   body: { path: "drafts/xxx.html" }
// 提交草稿审核：
//   · 站长：直接过审（走 publishDraft），发"已通过审核"消息
//   · 其他：选 1-2 位审核员，发消息通知
//
//  数据源：D1（drafts 表）
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken } from '../_lib/github.js';
import { publishDraft } from '../_lib/publish-draft.js';
import { getDraft } from '../_lib/drafts.js';
import { sendMessage } from '../_lib/messages.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const draftPath = (body.path || '').trim();
  if (!draftPath || !/^drafts\/[a-z0-9-]+\.html$/.test(draftPath)) {
    return json({ error: '草稿路径不合法' }, 400);
  }

  try {
    // ---- 从 D1 读草稿 ----
    const record = await getDraft(env, draftPath);
    if (!record) return json({ error: '找不到该草稿' }, 404);
    if (record.authorId == null) return json({ error: '草稿缺少 authorId' }, 400);
    if (record.authorId !== user.id) {
      return json({ error: '只能提交自己的草稿' }, 403);
    }

    // ---- 检查是否已有待审核记录 ----
    const existing = await env.DB.prepare(
      'SELECT status FROM draft_reviews WHERE draft_path = ?'
    ).bind(draftPath).first();
    if (existing && existing.status === 'pending') {
      return json({ error: '该草稿已在审核中' }, 409);
    }

    // ---- 站长：直接过审 ----
    if (user.is_owner) {
      await env.DB.prepare('DELETE FROM draft_reviews WHERE draft_path = ?')
        .bind(draftPath).run();

      const token = await getInstallationToken(env);

      try {
        const result = await publishDraft(env, token, draftPath, user, context);
        await sendMessage(env, user.id,
          '您的作品《' + (record.title || draftPath) + '》已通过审核。',
          null
        );
        return json({ success: true, direct: true, path: result.path });
      } catch (err) {
        return json({ error: '发布失败：' + err.message }, 500);
      }
    }

    // ---- 普通用户 / 管理员：走审核 ----
    const now = Date.now();

    //  只找最近活跃的管理员（最多 2 个），排除作者自己
    const adminRows = await env.DB.prepare(
      'SELECT id, username FROM users ' +
      'WHERE is_admin = 1 AND id != ? ' +
      'ORDER BY last_active_at DESC LIMIT 2'
    ).bind(user.id).all();

    var reviewerIds = [];
    var reviewerNames = [];

    (adminRows.results || []).forEach(function (r) {
      reviewerIds.push(r.id);
      reviewerNames.push(r.username);
    });

    if (reviewerIds.length === 0) {
      return json({
        error: '暂无可用的审核员。请联系站长任命至少一位管理员。'
      }, 503);
    }

    // 写审核记录
    await env.DB.prepare(
      'INSERT OR REPLACE INTO draft_reviews ' +
      '(draft_path, author_id, reviewer_ids, status, decided_by, created_at, decided_at, reject_reason) ' +
      'VALUES (?, ?, ?, ?, NULL, ?, NULL, NULL)'
    ).bind(
      draftPath,
      user.id,
      JSON.stringify(reviewerIds),
      'pending',
      now
    ).run();

    //  识别编辑副本
    var isEditCopy = /-edit-\d+\.html?$/i.test(draftPath);
    var titleText = record.title || draftPath;
    var verb = isEditCopy ? '更新' : '新草稿';

    // 给审核员发消息
    var reviewUrl = '/review#path=' + encodeURIComponent(draftPath);
    var msgContent = '有新的' + verb + '待审核：《' + titleText + '》\n' +
                     '作者：' + user.username + '\n' +
                     '审核链接：' + reviewUrl;

    for (var i = 0; i < reviewerIds.length; i++) {
      await sendMessage(env, reviewerIds[i], msgContent, null);
    }

    // 给作者发"已提交"消息
    await sendMessage(env, user.id,
      '您的' + (isEditCopy ? '更新' : '作品') + '《' + titleText + '》已提交审核，请等待。',
      null
    );

    return json({
      success: true,
      reviewers: reviewerNames,
      message: '已提交审核'
    });
  } catch (err) {
    return json({ error: err.message || String(err) }, 500);
  }
}