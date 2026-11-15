// POST /api/submit-review  { path: "drafts/xxx" }
// 权限：草稿作者本人
// 用途：提交草稿审核
//
// 站长提交时直接走 publishDraft 发布。其他用户提交时，选择最近活跃的
// 1-2 位管理员或站长，发送待审核通知。

import { json, requireLogin, readJsonBody } from '../_lib/auth.js';
import { getInstallationToken } from '../_lib/github.js';
import { publishDraft } from '../_lib/publish-draft.js';
import { getDraft } from '../_lib/drafts.js';
import { sendMessage, getActiveReviewers } from '../_lib/messages.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const draftPath = (body.path || '').trim();
  if (!draftPath || !/^drafts\/(?:theme_)?[a-z0-9_\-]+(?:\.css)?\.html$/i.test(draftPath)) {
    return json({ error: '草稿路径不合法' }, 400);
  }

  try {
    const record = await getDraft(env, draftPath);
    if (!record) return json({ error: '找不到该草稿' }, 404);
    if (record.authorId == null) return json({ error: '草稿缺少 authorId' }, 400);
    if (record.authorId !== user.id) {
      return json({ error: '只能提交自己的草稿' }, 403);
    }

    const existing = await env.DB.prepare('SELECT status FROM draft_reviews WHERE draft_path = ?')
      .bind(draftPath)
      .first();
    if (existing && existing.status === 'pending') {
      return json({ error: '该草稿已在审核中' }, 409);
    }

    // 站长提交时直接发布。先清除已有的审核记录，避免遗留历史状态。
    if (user.is_owner) {
      await env.DB.prepare('DELETE FROM draft_reviews WHERE draft_path = ?').bind(draftPath).run();

      const token = await getInstallationToken(env);

      try {
        const result = await publishDraft(env, token, draftPath, user, context);
        context.waitUntil(
          sendMessage(
            env,
            user.id,
            '您的作品《' + (record.title || draftPath) + '》已通过审核。',
            null,
          ),
        );
        return json({ success: true, direct: true, path: result.path });
      } catch (e) {
        return json({ error: '发布失败：' + e.message }, 500);
      }
    }

    // 普通用户 / 管理员：走审核流程。
    // 选择最近活跃的 1-2 位审核员（管理员或站长），排除作者本人。
    const now = Date.now();
    const reviewers = await getActiveReviewers(env, 'draft', user.id, 2);
    const reviewerIds = reviewers.map((r) => r.id);
    const reviewerNames = reviewers.map((r) => r.username);

    if (reviewerIds.length === 0) {
      return json(
        {
          error: '暂无可用的审核员。请联系站长任命至少一位管理员。',
        },
        503,
      );
    }

    await env.DB.prepare(
      'INSERT OR REPLACE INTO draft_reviews ' +
        '(draft_path, author_id, reviewer_ids, status, decided_by, created_at, decided_at, reject_reason) ' +
        'VALUES (?, ?, ?, ?, NULL, ?, NULL, NULL)',
    )
      .bind(draftPath, user.id, JSON.stringify(reviewerIds), 'pending', now)
      .run();

    // 编辑副本的标题去掉"（编辑副本）"后缀，通知中使用更简洁的标题
    const isEditCopy = /_edit_[a-z0-9]+\.html$/i.test(draftPath);
    const titleText = record.title || draftPath;
    const verb = isEditCopy ? '更新' : '新草稿';

    const reviewUrl = '/review#path=' + encodeURIComponent(draftPath);
    const msgContent =
      '有新的' +
      verb +
      '待审核：《' +
      titleText +
      '》\n' +
      '作者：' +
      user.username +
      '\n' +
      '审核链接：' +
      reviewUrl;

    for (let i = 0; i < reviewerIds.length; i++) {
      context.waitUntil(sendMessage(env, reviewerIds[i], msgContent, null));
    }

    context.waitUntil(
      sendMessage(
        env,
        user.id,
        '您的' + (isEditCopy ? '更新' : '作品') + '《' + titleText + '》已提交审核，请等待。',
        null,
      ),
    );

    return json({
      success: true,
      reviewers: reviewerNames,
      message: '已提交审核',
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

// Pages 部署兼容：只导出 onRequestPost 的路由在本站的构建形态下不会被
// 注册（实测 POST 返回 404），而导出 onRequest 的路由正常。此处补一个
// 方法感知的分发入口，避免把 GET 也错误地送进 POST 处理器。
export async function onRequest(context) {
  const method = context.request.method;
  if (method !== 'POST') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'POST', 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  return onRequestPost(context);
}
