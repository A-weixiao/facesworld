// GET /api/review-info?type=draft|file&path=xxx
// 权限：登录用户。按角色返回不同视图：
//   · 站长 / 管理员        完整信息 + canReview 标记
//   · 作者 / 上传者本人     仅返回状态
//   · 其他登录用户          无权限

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getDraft } from '../_lib/drafts.js';
import { getInstallationToken, getFileRaw } from '../_lib/github.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  const url = new URL(request.url);
  const type = (url.searchParams.get('type') || 'draft').trim();
  const rawPath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');

  if (type !== 'draft' && type !== 'file') {
    return json({ error: 'type 必须是 draft 或 file' }, 400);
  }

  if (type === 'draft') {
    if (!rawPath || !/^drafts\/(?:theme_)?[a-z0-9_\-]+(?:\.css)?\.html$/i.test(rawPath)) {
      return json({ error: '路径不合法' }, 400);
    }
    return handleDraftInfo(context, user, rawPath);
  }

  if (!/^local--files-pending\/[^/]+$/.test(rawPath)) {
    return json({ error: '路径不合法' }, 400);
  }
  return handleFileInfo(context, user, rawPath);
}

async function handleDraftInfo(context, user, draftPath) {
  const { env } = context;

  try {
    const review = await env.DB.prepare(
      'SELECT * FROM draft_reviews WHERE draft_path = ?'
    ).bind(draftPath).first();

    const isOwner = user.is_owner === true;
    const isAdmin = user.is_admin === true;
    const isModerator = isOwner || isAdmin;
    const isAuthor = review && review.author_id === user.id;

    // 骨架完整性自动检测（仅限网页草稿）
    let warnings = [];
    if (!/\.css(\.html)?$/i.test(draftPath) && !/^drafts\/theme-/.test(draftPath)) {
      try {
        const token = await getInstallationToken(env);
        const content = await getFileRaw(token, draftPath);
        if (content) {
          if (!/<aside[^>]*id="leftSidebar"/i.test(content)) warnings.push('缺失侧栏骨架 (<aside id="leftSidebar">)');
          if (!/<header[^>]*class="site-header"/i.test(content)) warnings.push('缺失头部骨架 (<header class="site-header">)');
          if (!/<!--\s*EDIT_START\s*-->/.test(content)) warnings.push('缺失正文标记 (<!-- EDIT_START -->)');
          if (!/<!--\s*EDIT_END\s*-->/.test(content)) warnings.push('缺失正文标记 (<!-- EDIT_END -->)');

          // 授权检查：JS 注入依赖此容器
          const hasLicenseRoot = /id=["']fw-license-root["']/i.test(content);
          if (!hasLicenseRoot) {
            warnings.push('页面缺失授权容器 (<div id="fw-license-root"></div>)，系统无法自动注入版权声明。');
          }

          // 警告块检查：简单的高危词匹配
          const hasHighRiskWords = /(血肉|尸体|内脏|剥皮|断肢|血腥)/.test(content);
          const hasWarningBlock = /class=["'][^"']*(tut-warn|notice-box|darkblock)[^"']*["']/i.test(content);
          if (hasHighRiskWords && !hasWarningBlock) {
            warnings.push('文本包含潜在的生理不适描写，但未发现内容警告块。');
          }
        }
      } catch (e) {
        console.warn('[review-info] 骨架检测失败:', e.message);
      }
    }

    const status = review ? review.status : null;
    const pending = status === 'pending';

    // 审核权限：审核员，且不能审核自己的草稿（站长例外）
    const canReview = pending && isModerator && (!isAuthor || isOwner);

    if (isModerator) {
      // 标题与标签需从 drafts 表查询
      let title = draftPath;
      let tags = [];
      let originalContent = null; // 用于 Diff
      if (review) {
        try {
          const rec = await getDraft(env, draftPath);
          if (rec && rec.title) title = rec.title;
          if (rec && Array.isArray(rec.tags)) tags = rec.tags;
        } catch (e) {}

        // 如果是编辑副本，尝试拉取原始页面的内容用于对比
        const editMatch = draftPath.match(/^drafts\/(.+)\.html$/i); // 这里修正了原代码漏掉的 $ 和 \ 匹配
        if (editMatch && editMatch[1].includes('-edit-')) {
          const originalPath = editMatch[1].split('-edit-')[0] + '.html';
          try {
            const token = await getInstallationToken(env);
            const orig = await getFileRaw(token, originalPath);
            if (orig) originalContent = orig;
          } catch (e) {
            console.warn('[review-info] 获取原文件对比失败:', e.message);
          }
        }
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
        warnings: warnings,
        originalContent: originalContent // 把原文件传给前端
      });
    }

    if (isAuthor) {
      return json({
        path: draftPath,
        status,
        canReview: false,
        rejectReason: review && status === 'rejected' ? review.reject_reason : null,
        decidedAt: review ? review.decided_at : null,
        type: 'draft'
      });
    }

    return json({ forbidden: true, status: null, type: 'draft' });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

async function handleFileInfo(context, user, pendingPath) {
  const { env } = context;

  try {
    const review = await env.DB.prepare(
      'SELECT * FROM file_reviews WHERE pending_path = ?'
    ).bind(pendingPath).first();

    if (!review) {
      return json({ forbidden: true, status: null, type: 'image' });
    }

    const isOwner = user.is_owner === true;
    const isAdmin = user.is_admin === true;
    const isModerator = isOwner || isAdmin;
    const isUploader = review.uploader_id === user.id;

    const pending = review.status === 'pending';
    const canReview = pending && isModerator && (!isUploader || isOwner);

    if (isModerator) {
      return json({
        path: pendingPath,
        url: '/' + pendingPath,
        name: review.final_name,
        status: review.status,
        uploaderId: review.uploader_id,
        canReview,
        rejectReason: review.reject_reason,
        decidedAt: review.decided_at,
        type: 'image'
      });
    }

    if (isUploader) {
      return json({
        path: pendingPath,
        name: review.final_name,
        status: review.status,
        canReview: false,
        rejectReason: review.status === 'rejected' ? review.reject_reason : null,
        decidedAt: review.decided_at,
        type: 'image'
      });
    }

    return json({ forbidden: true, status: null, type: 'image' });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}