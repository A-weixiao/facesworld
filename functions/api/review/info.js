// GET /api/review/info?type=draft|file&path=xxx
// 权限：登录用户。按角色返回不同视图：
//   · 站长 / 管理员        完整信息 + canReview 标记
//   · 作者 / 上传者本人     仅返回状态
//   · 其他登录用户          无权限

import { getUserFromRequest } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { getDraft } from '../../_lib/drafts.js';
import { getInstallationToken, getFileRaw } from '../../_lib/github.js';
import { isEditCopyPath, safeErrorText } from '../../_lib/util.js';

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
    const review = await env.DB.prepare('SELECT * FROM draft_reviews WHERE draft_path = ?')
      .bind(draftPath)
      .first();

    const isOwner = user.is_owner === true;
    const isAdmin = user.is_admin === true;
    const isModerator = isOwner || isAdmin;
    const isAuthor = review && review.author_id === user.id;

    // 判断是否是站长特权操作（草稿作者是站长，或当前审核员是站长）
    let isAuthorOwner = false;
    if (review && review.author_id) {
      const authorRow = await env.DB.prepare('SELECT is_owner FROM users WHERE id = ?')
        .bind(review.author_id)
        .first();
      if (authorRow && authorRow.is_owner) isAuthorOwner = true;
    }
    // 如果当前审核员是站长，也可以忽略所有警告
    const isAuditorOwner = user.is_owner === true;
    const skipSecurityWarnings = isAuthorOwner || isAuditorOwner;

    // 骨架完整性自动检测（仅限网页草稿）。
    // 板式展示页是系统生成的，文件名用下划线（drafts/theme_xxx.html），
    // 原先的 /^drafts\/theme-/ 永远不匹配，展示页会被当成网页草稿去检查骨架。
    const warnings = [];
    if (!/\.css(\.html)?$/i.test(draftPath) && !/^drafts\/theme_/.test(draftPath)) {
      try {
        const token = await getInstallationToken(env);
        const content = await getFileRaw(token, draftPath);
        if (content) {
          // 1. 骨架检查（不管是谁，骨架破坏还是会报红字，提醒你一下，但你可以无视）
          if (!/<aside[^>]*id="leftSidebar"/i.test(content))
            warnings.push('缺失侧栏骨架 (<aside id="leftSidebar">)');
          if (!/<header[^>]*class="site-header"/i.test(content))
            warnings.push('缺失头部骨架 (<header class="site-header">)');
          if (!/<!--\s*EDIT_START\s*-->/.test(content))
            warnings.push('缺失正文标记 (<!-- EDIT_START -->)');
          if (!/<!--\s*EDIT_END\s*-->/.test(content))
            warnings.push('缺失正文标记 (<!-- EDIT_END -->)');

          // 2. 版权声明检查
          const hasLicenseRoot = /id=["']fw-license-root["']/i.test(content);
          if (!hasLicenseRoot) {
            warnings.push(
              '页面缺失授权容器 (<div id="fw-license-root"></div>)，系统无法自动注入版权声明。',
            );
          }

          // 3. 脚本拦截（仅对非站长生效）
          // invalidActionFound 需在 if 块外声明：块内的检测结果要在块外
          // 追加"已拦截"提示，声明在块内会导致块外读取时 ReferenceError。
          let invalidActionFound = false;
          if (!skipSecurityWarnings) {
            const hasScriptTag = /<script/i.test(content);
            const hasInlineEvent = /\bon[a-z]+\s*=/i.test(content);
            const hasJsProtocol = /href\s*=\s*["']?\s*javascript:(?!;|void\(0\);)/i.test(content);
            if (hasScriptTag || hasInlineEvent || hasJsProtocol) {
              warnings.push('严重违规：页面包含 <script> 标签、内联事件或危险 javascript: 协议。');
            }

            // 4. 声明式事件总线安全检查（仅对非站长生效）
            const FW_ALLOWED_ACTIONS = [
              'toggle',
              'add',
              'remove',
              'scroll',
              'copy',
              'copy-from',
              'dialog',
              'attr',
              'style',
            ];
            const fwOnMatches = content.matchAll(/data-fw-on=["']([^"']+)["']/gi);
            for (const match of fwOnMatches) {
              const parts = match[1].split('|');
              const action = (parts[0] || '').trim().toLowerCase();
              if (!FW_ALLOWED_ACTIONS.includes(action)) {
                warnings.push(`违规：发现未授权的交互动作 data-fw-on="${action}"。`);
                invalidActionFound = true;
                break;
              }

              // 深度检查 attr 和 style 动作
              if (action === 'attr') {
                const attrName = (parts[2] || '').trim().toLowerCase();
                const attrValue = parts
                  .slice(3)
                  .join('|')
                  .replace(/[\u0000-\u0020]+/g, '')
                  .toLowerCase();
                const blockedAttrs = [
                  'action',
                  'formaction',
                  'href',
                  'srcdoc',
                  'srcset',
                  'style',
                  'xlink:href',
                ];
                if (
                  attrName.indexOf('on') === 0 ||
                  blockedAttrs.includes(attrName) ||
                  (attrName === 'src' && /^(?:javascript|vbscript|data):/.test(attrValue))
                ) {
                  warnings.push('违规：禁止通过 data-fw-on="attr" 动态修改危险属性或 URL。');
                  invalidActionFound = true;
                  break;
                }
              }
              if (action === 'style') {
                const styleProp = (parts[2] || '').trim().toLowerCase();
                const styleValue = parts
                  .slice(3)
                  .join('|')
                  .replace(/[\u0000-\u0020]+/g, '')
                  .toLowerCase();
                if (
                  ['position', 'z-index', 'display', 'visibility', 'csstext'].includes(styleProp) ||
                  /(?:^|[^a-z0-9_-])(?:javascript|vbscript|data):/.test(styleValue) ||
                  /expression\s*\(/.test(styleValue)
                ) {
                  warnings.push(
                    `违规：禁止通过 data-fw-on="style" 动态修改危险样式 (${styleProp})。`,
                  );
                  invalidActionFound = true;
                  break;
                }
              }
              if (action === 'copy-from') {
                const target = (parts[1] || '').trim();
                const mode = (parts[2] || 'text').trim().toLowerCase();
                if (!target || !['text', 'value'].includes(mode)) {
                  warnings.push('违规：data-fw-on="copy-from" 只允许复制目标元素的文本或值。');
                  invalidActionFound = true;
                  break;
                }
              }
              if (action === 'dialog') {
                const target = (parts[1] || '').trim();
                const command = (parts[2] || '').trim().toLowerCase();
                if (!target || !['open', 'close'].includes(command)) {
                  warnings.push('违规：data-fw-on="dialog" 只允许打开或关闭指定对话框。');
                  invalidActionFound = true;
                  break;
                }
              }
            }
          }

          if (invalidActionFound) {
            warnings.push('系统已拦截违规交互代码，请修改。');
          }

          // 5. 内容警告检查（谁都要注意）
          const hasHighRiskWords = /(血肉|尸体|内脏|剥皮|断肢|血腥)/.test(content);
          const hasWarningBlock = /class=["'][^"']*(tut-warn|notice-box|darkblock)[^"']*["']/i.test(
            content,
          );
          if (hasHighRiskWords && !hasWarningBlock) {
            warnings.push('文本包含潜在的生理不适描写，但未发现内容警告块。');
          }
        }
      } catch (e) {}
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

        // 如果是编辑副本，尝试拉取原始页面的内容用于对比。
        //
        // 编辑副本的命名是 drafts/<base>_edit_<uniq>.html（见
        // api/edit-copy.js）。这里原先判定 '-edit-'（连字符），永远不成立，
        // 于是审核界面的 Diff 区块从来没有原文件可对比 —— 审核员只能看到
        // 新版内容，看不到改了什么。统一用 _lib/util.js 的 isEditCopyPath
        // 判定，避免又一处手抄分隔符。
        if (isEditCopyPath(draftPath)) {
          const m = draftPath.match(/^drafts\/(.+)_edit_[a-z0-9]+\.html?$/i);
          const originalPath = m ? m[1] + '.html' : null;
          if (originalPath) {
            try {
              const token = await getInstallationToken(env);
              const orig = await getFileRaw(token, originalPath);
              if (orig) originalContent = orig;
            } catch (e) {
              console.warn('[review-info] 获取原文件对比失败:', e.message);
            }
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
        originalContent: originalContent, // 把原文件传给前端
      });
    }

    if (isAuthor) {
      return json({
        path: draftPath,
        status,
        canReview: false,
        rejectReason: review && status === 'rejected' ? review.reject_reason : null,
        decidedAt: review ? review.decided_at : null,
        type: 'draft',
      });
    }

    return json({ forbidden: true, status: null, type: 'draft' });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

async function handleFileInfo(context, user, pendingPath) {
  const { env } = context;

  try {
    const review = await env.DB.prepare('SELECT * FROM file_reviews WHERE pending_path = ?')
      .bind(pendingPath)
      .first();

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
        type: 'image',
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
        type: 'image',
      });
    }

    return json({ forbidden: true, status: null, type: 'image' });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
