// ==============================================================
// functions/_lib/publish-draft.js
// 把草稿发布为正式页面（内部函数）
//
//  数据源：D1（drafts 表 + pages 表）
//
//  两种发布模式：
//    · 普通草稿 → 新建页面 /xxx.html
//    · 编辑副本（xxx-edit-{ts}.html）→ 覆盖 /xxx.html
//      保留原页面的 author / authorId / date / coAuthors / 评论 / 评分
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

export async function publishDraft(env, token, draftPath, user, context) {
  // ---- 1) 从 D1 读草稿 ----
  const record = await getDraft(env, draftPath);

  if (!record) {
    //  可能上次已经发布完成（D1 记录已删）
    const rawName = draftPath.replace(/^drafts\//, '');
    const editMatch = rawName.match(/^(.+)-edit-\d+\.html?$/i);
    const checkName = editMatch ? editMatch[1] + '.html' : rawName;
    const targetMetaCheck = await getFileMeta(token, checkName);
    if (targetMetaCheck) {
      const pageRec = await getPage(env, checkName);
      if (pageRec) {
        return {
          success: true,
          path: '/' + checkName,
          resumed: true,
          overwrite: !!editMatch
        };
      }
    }
    throw new Error('找不到该草稿');
  }
  if (record.authorId == null) throw new Error('草稿缺少 authorId');

  // ---- 2) 目标路径 ----
  const rawName = draftPath.replace(/^drafts\//, '');
  const editMatch = rawName.match(/^(.+)-edit-\d+\.html?$/i);
  const isEditCopy = !!editMatch;

  const fileName = isEditCopy ? editMatch[1] + '.html' : rawName;
  const targetPath = fileName;
  const targetFullPath = '/' + targetPath;

  // ---- 3) 探测根目录 ----
  const targetMeta = await getFileMeta(token, targetPath);

  // ---- 4) 读草稿内容 ----
  const draftContent = await getFileRaw(token, draftPath);

  // ---- 5) 写根目录 HTML ----
  if (targetMeta) {
    //  目标已存在
    if (draftContent === null) {
      //  草稿文件已被删 → 视为"写文件已完成"，跳过
    } else {
      let targetContent = null;
      try { targetContent = await getFileRaw(token, targetPath); }
      catch (e) { throw new Error('读取目标文件失败：' + e.message); }

      if (targetContent === draftContent) {
        //  内容相同 → 跳过 putFile
      } else if (isEditCopy) {
        //  编辑副本 → 允许覆盖
        await putFile(
          token,
          targetPath,
          draftContent,
          'Update: ' + targetPath + ' (edit copy by ' + user.username + ')',
          targetMeta.sha
        );
      } else {
        throw new Error('根目录已存在同名文件 ' + targetPath + '，且内容不同');
      }
    }
  } else {
    //  目标不存在 → 新建
    if (draftContent === null) throw new Error('草稿文件不存在');
    await putFile(
      token,
      targetPath,
      draftContent,
      'Publish: ' + targetPath + ' (by ' + user.username + ')'
    );
  }

  // ---- 6) 写 D1 pages ----
  if (isEditCopy && targetMeta) {
    //  编辑副本：保留原页面的元数据（author / authorId / date / coAuthors）
    const existingPage = await getPage(env, targetPath);

    if (existingPage) {
      //  去掉"（编辑副本）"后缀
      var cleanTitle = String(record.title || '').replace(/（编辑副本）\s*$/, '');
      if (!cleanTitle) cleanTitle = existingPage.title || targetPath;

      await upsertPage(env, {
        path: targetFullPath,
        title: cleanTitle,
        tags: (Array.isArray(record.tags) && record.tags.length)
          ? record.tags
          : (existingPage.tags || []),
        author: existingPage.author,
        authorId: existingPage.authorId,
        date: existingPage.date,
        coAuthors: existingPage.coAuthors || [],
        moveVotes: existingPage.moveVotes || [],
        moveVoteTarget: existingPage.moveVoteTarget || null,
        allowMoveByAdmin: existingPage.allowMoveByAdmin || false,
        lastMovedAt: existingPage.lastMovedAt || 0
      });
    } else {
      //  目标无 page 记录（异常情况）→ 走新建路径
      var currentAuthor2 = record.author;
      try {
        const uRow = await env.DB.prepare(
          'SELECT username FROM users WHERE id = ?'
        ).bind(record.authorId).first();
        if (uRow && uRow.username) currentAuthor2 = uRow.username;
      } catch (e) {}

      await upsertPage(env, {
        path: targetFullPath,
        title: String(record.title || '').replace(/（编辑副本）\s*$/, '') || targetPath,
        tags: record.tags || [],
        author: currentAuthor2,
        authorId: record.authorId,
        date: record.date || formatBeijingDate()
      });
    }
  } else {
    //  普通草稿：新建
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
  }

  // ---- 7) 删 D1 草稿记录 ----
  await deleteDraft(env, draftPath);

  // ---- 7.5) 归档降级（仅普通草稿） ----
  //    编辑副本不触发 —— 原页面本来就存在，降级逻辑会和它的归档冲突
  if (!isEditCopy) {
    try {
      const trimmedPath = 'trimmed-' + targetPath;
      const trimmedMeta = await getFileMeta(token, trimmedPath);

      if (trimmedMeta) {
        const oldPath = 'old-' + targetPath;
        await cascadePushDown(token, env, oldPath);
        await renameSinglePage(token, env, trimmedPath, oldPath);
      }
    } catch (e) {
      console.warn('[publish-draft] 归档降级失败:', e.message);
    }
  }

  // ---- 8) 删草稿文件 ----
  try {
    const draftMeta = await getFileMeta(token, draftPath);
    if (draftMeta) {
      await deleteFile(token, draftPath, 'Remove draft: ' + draftPath, draftMeta.sha);
    }
  } catch (e) {
    console.warn('[publish-draft] 删草稿文件失败:', e.message);
  }

  // ---- 9) 异步：镜像 + 反链 ----
  if (context) {
    scheduleMirror(token, env, context);
    scheduleDraftsMirror(token, env, context);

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

  return {
    success: true,
    path: targetFullPath,
    overwrite: isEditCopy && !!targetMeta,
    originalPath: targetFullPath
  };
}

/** 便捷：从 user 或 D1 读 token */
export async function getTokenForPublish(env) {
  return await getInstallationToken(env);
}