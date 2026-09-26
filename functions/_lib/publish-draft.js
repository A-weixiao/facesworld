// ==============================================================
// functions/_lib/publish-draft.js
// 把草稿发布为正式页面（内部函数）
// 供 publish.js / submit-review.js / review-decision.js 共用
// ==============================================================

import {
  getInstallationToken, getFileRaw, getFileMeta, putFile, deleteFile, safeUpdate
} from './github.js';
import { upsertPage, scheduleMirror } from './pages.js';
import { formatBeijingDate } from './datetime.js';
import { formatJsonArray } from './auth.js';

const DRAFTS_FILE = 'drafts.json';

/**
 * 发布草稿
 * @returns { success: true, path: '/' + targetPath }
 * @throws Error 任何步骤失败
 */
export async function publishDraft(env, token, draftPath, user, context) {
  // 1) 读 drafts.json
  const draftsRaw = await getFileRaw(token, DRAFTS_FILE);
  if (!draftsRaw) throw new Error('drafts.json 不存在');

  let drafts;
  try { drafts = JSON.parse(draftsRaw); }
  catch (e) { throw new Error('drafts.json 格式错误'); }
  if (!Array.isArray(drafts)) throw new Error('drafts.json 格式错误');

  const idx = drafts.findIndex(function (d) { return d.path === draftPath; });
  if (idx === -1) throw new Error('找不到该草稿');

  const record = drafts[idx];
  if (record.authorId == null) throw new Error('草稿缺少 authorId');

  // 2) 目标路径
  const fileName = draftPath.replace(/^drafts\//, '');
  const targetPath = fileName;

  // 3) 检查根目录同名文件
  const targetExists = await getFileMeta(token, targetPath);
  if (targetExists) {
    throw new Error('根目录已存在同名文件 ' + targetPath + '，请修改草稿文件名后重试');
  }

  // 4) 读草稿内容
  const draftContent = await getFileRaw(token, draftPath);
  if (!draftContent) throw new Error('草稿文件不存在');

  // 5) 写根目录
  await putFile(
    token,
    targetPath,
    draftContent,
    'Publish: ' + targetPath + ' (by ' + user.username + ')'
  );

  // 6) 写 D1
  await upsertPage(env, {
    path: '/' + targetPath,
    title: record.title,
    tags: record.tags || [],
    author: record.author,
    authorId: record.authorId,
    date: record.date || formatBeijingDate()
  });

  // 7) 删 drafts.json 记录
  await safeUpdate(
    token,
    DRAFTS_FILE,
    function (draftsList) {
      var i = draftsList.findIndex(function (d) { return d.path === draftPath; });
      if (i !== -1) draftsList.splice(i, 1);
      return formatJsonArray(draftsList);
    },
    'Remove draft entry: ' + draftPath
  );

  // 8) 删草稿文件
  try {
    const draftMeta = await getFileMeta(token, draftPath);
    if (draftMeta) {
      await deleteFile(token, draftPath, 'Remove draft: ' + draftPath, draftMeta.sha);
    }
  } catch (e) {
    console.warn('[publish-draft] 删草稿文件失败:', e.message);
  }

  // 9) 异步镜像
  if (context) scheduleMirror(token, env, context);

  return { success: true, path: '/' + targetPath };
}

/** 便捷：从 user 或 D1 读 token */
export async function getTokenForPublish(env) {
  return await getInstallationToken(env);
}