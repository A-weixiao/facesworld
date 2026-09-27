// ==============================================================
// functions/_lib/publish-draft.js
// 把草稿发布为正式页面（内部函数）
// 供 publish.js / submit-review.js / review-decision.js 共用
//
//  数据源：D1（drafts 表 + pages 表）
//  草稿 HTML 文件仍在 GitHub drafts/ 目录
// ==============================================================

import {
  getInstallationToken, getFileRaw, getFileMeta, putFile, deleteFile
} from './github.js';
import { getPage, upsertPage, scheduleMirror } from './pages.js';
import { getDraft, deleteDraft, scheduleDraftsMirror } from './drafts.js';
import { formatBeijingDate } from './datetime.js';
import {
  cascadePushDown, renameSinglePage
} from './page-rename.js';

/**
 * 发布草稿
 * @returns { success: true, path: '/' + targetPath }
 * @throws Error 任何步骤失败
 */
export async function publishDraft(env, token, draftPath, user, context) {
  // ---- 1) 从 D1 读草稿 ----
  const record = await getDraft(env, draftPath);

  if (!record) {
    //  可能上次已经发布完成（D1 记录已删），检查根目录是否有文件
    //  如果有 → 视为已成功，直接返回
    const fileNameCheck = draftPath.replace(/^drafts\//, '');
    const targetPathCheck = fileNameCheck;
    const targetMetaCheck = await getFileMeta(token, targetPathCheck);
    if (targetMetaCheck) {
      const pageRec = await getPage(env, targetPathCheck);
      if (pageRec) {
        return { success: true, path: '/' + targetPathCheck, resumed: true };
      }
    }
    throw new Error('找不到该草稿');
  }
  if (record.authorId == null) throw new Error('草稿缺少 authorId');

  // ---- 2) 目标路径 ----
  const fileName = draftPath.replace(/^drafts\//, '');
  const targetPath = fileName;
  const targetFullPath = '/' + targetPath;

  // ---- 3) 探测根目录是否已有同名文件 ----
  const targetMeta = await getFileMeta(token, targetPath);

  // ---- 4) 读草稿内容 ----
  const draftContent = await getFileRaw(token, draftPath);

  // ---- 5) 写根目录 HTML（幂等） ----
  if (targetMeta) {
    //  根目录已有文件：可能是"上次写到这步失败"的残留
    if (draftContent === null) {
      //  草稿文件已被删 → 认为"写文件"已完成，跳过
    } else {
      let targetContent = null;
      try { targetContent = await getFileRaw(token, targetPath); }
      catch (e) { throw new Error('读取目标文件失败：' + e.message); }

      if (targetContent !== draftContent) {
        throw new Error('根目录已存在同名文件 ' + targetPath + '，且内容不同');
      }
      // 内容相同 → 跳过 putFile
    }
  } else {
    if (draftContent === null) throw new Error('草稿文件不存在');
    await putFile(
      token,
      targetPath,
      draftContent,
      'Publish: ' + targetPath + ' (by ' + user.username + ')'
    );
  }

  // ---- 6) 写 D1 pages ----
  //  用 D1 里的当前用户名，而不是草稿里的历史快照
  var currentAuthor = record.author;
  try {
    const uRow = await env.DB.prepare(
      'SELECT username FROM users WHERE id = ?'
    ).bind(record.authorId).first();
    if (uRow && uRow.username) currentAuthor = uRow.username;
  } catch (e) {
    console.warn('[publish-draft] 查当前用户名失败:', e.message);
  }

  await upsertPage(env, {
    path: targetFullPath,
    title: record.title,
    tags: record.tags || [],
    author: currentAuthor,
    authorId: record.authorId,
    date: record.date || formatBeijingDate()
  });

  // ---- 7) 删 D1 草稿记录 ----
  await deleteDraft(env, draftPath);

  // ---- 7.5) 归档降级 ----
  //   如果仓库里存在 trimmed-xxx.html（旧版归档），
  //   正式页面发布后把它降级为 old-xxx.html。
  //   old-xxx.html 若已存在，先级联下推为 old-old-xxx.html。
  //
  //   失败不阻断发布 —— 只是抛个警告。
  try {
    const trimmedPath = 'trimmed-' + targetPath;
    const trimmedMeta = await getFileMeta(token, trimmedPath);

    if (trimmedMeta) {
      const oldPath = 'old-' + targetPath;

      // 先给 old-xxx.html 腾位置
      await cascadePushDown(token, env, oldPath);

      // 再把 trimmed-xxx.html → old-xxx.html
      await renameSinglePage(token, env, trimmedPath, oldPath);
    }
  } catch (e) {
    console.warn('[publish-draft] 归档降级失败:', e.message);
  }


  // ---- 8) 删草稿文件（幂等：不存在则跳过） ----
  try {
    const draftMeta = await getFileMeta(token, draftPath);
    if (draftMeta) {
      await deleteFile(token, draftPath, 'Remove draft: ' + draftPath, draftMeta.sha);
    }
  } catch (e) {
    console.warn('[publish-draft] 删草稿文件失败:', e.message);
  }

  // ---- 9) 异步：镜像 + 反链重算 ----
  if (context) {
    scheduleMirror(token, env, context);        // pages.json
    scheduleDraftsMirror(token, env, context);  // drafts.json

    //  反链重算 —— 页面/归档改名后，反链目标也变了
    context.waitUntil(
      (async function () {
        try {
          const { rebuildBacklinks } = await import('./backlinks.js');
          await rebuildBacklinks(token, env);
        } catch (e) {
          console.error('[publish-draft] 反链重算失败:', e.message);
        }
      })()
    );
  }

  return { success: true, path: targetFullPath };
}

/** 便捷：从 user 或 D1 读 token */
export async function getTokenForPublish(env) {
  return await getInstallationToken(env);
}