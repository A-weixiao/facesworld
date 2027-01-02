// POST /api/review/submit  { path: "drafts/xxx" }
// 权限：草稿作者本人
// 用途：提交草稿审核
//
// 站长提交时直接走 publishDraft 发布。其他用户提交时，选择最近活跃的
// 1-2 位管理员或站长，发送待审核通知。

import { requireLogin } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { getInstallationToken } from '../../_lib/github.js';
import { publishDraft } from '../../_lib/publish-draft.js';
import { getDraft } from '../../_lib/drafts.js';
import { sendMessage, getActiveReviewers } from '../../_lib/messages.js';
import { checkRateLimit } from '../../_lib/ratelimit.js';

export async function onRequest(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  // 提交审核的限流。
  //
  // 这个端点会写 draft_reviews、给审核员和自己各发一条私信，站长调用时
  // 还会直接触发 publishDraft（写 GitHub + 改 pages 表）。不限流的话
  // 一个脚本就能把审核队列和私信箱刷满。
  const rl = await checkRateLimit(env, 'review-submit:' + user.id, 60 * 1000, 10, context);
  if (!rl.ok) {
    return json({ error: '操作过于频繁，请稍后再试' }, 429);
  }

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const draftPath = (body.path || '').trim();
  // 只认有 D1 记录的草稿：普通草稿与板式展示页。板式样式本体
  // （drafts/xxx.css）不单独入库，提交审核走它对应的展示页。
  if (!draftPath || !/^drafts\/(?:theme_)?[a-z0-9_\-]+\.html$/i.test(draftPath)) {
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
        return json({ error: '发布失败：' + safeErrorText(e) }, 500);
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
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
