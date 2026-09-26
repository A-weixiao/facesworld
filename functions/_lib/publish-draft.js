// ==============================================================
// functions/_lib/publish-draft.js
// 把草稿发布为正式页面（内部函数）
// 供 publish.js / submit-review.js / review-decision.js 共用
// ==============================================================

import {
  getInstallationToken, getFileRaw, getFileMeta, putFile, deleteFile, safeUpdate
} from './github.js';
import { getPage, upsertPage, scheduleMirror } from './pages.js';
import { formatBeijingDate } from './datetime.js';
import { formatJsonArray } from './auth.js';

const DRAFTS_FILE = 'drafts.json';

/**
 * 发布草稿
 * @returns { success: true, path: '/' + targetPath }
 * @throws Error 任何步骤失败
 */
export async function publishDraft(env, token, draftPath, user, context) {
  // ---- 1) 读 drafts.json ----
  const draftsRaw = await getFileRaw(token, DRAFTS_FILE);
  if (!draftsRaw) throw new Error('drafts.json 不存在');

  let drafts;
  try { drafts = JSON.parse(draftsRaw); }
  catch (e) { throw new Error('drafts.json 格式错误'); }
  if (!Array.isArray(drafts)) throw new Error('drafts.json 格式错误');

  const idx = drafts.findIndex(function (d) { return d.path === draftPath; });
  const record = idx === -1 ? null : drafts[idx];

  // ---- 2) 目标路径 ----
  const fileName = draftPath.replace(/^drafts\//, '');
  const targetPath = fileName;
  const targetFullPath = '/' + targetPath;

  // ---- 3) 探测现有状态 ----
  const targetMeta = await getFileMeta(token, targetPath);

  //  ★ 完整完成态：drafts.json 无记录 + 根目录有文件 + D1 有记录
  //     说明上次跑完了但调用方没收到成功——直接返回
  if (!record && targetMeta) {
    const pageRec = await getPage(env, targetPath);
    if (pageRec) {
      return { success: true, path: targetFullPath, resumed: true };
    }
  }

  if (!record) throw new Error('找不到该草稿');
  if (record.authorId == null) throw new Error('草稿缺少 authorId');

  // ---- 4) 读草稿内容 ----
  const draftContent = await getFileRaw(token, draftPath);

  // ---- 5) 写根目录 HTML（幂等） ----
  if (targetMeta) {
    //  ★ 根目录已有文件：可能是"上次写到这步失败"的残留
    if (draftContent === null) {
      // 草稿文件已被删 → 认为"写文件"已完成，跳过
      // （这是第 7 步之后的状态，但 drafts.json 没更新）
    } else {
      // 草稿文件还在 → 比较内容
      let targetContent = null;
      try { targetContent = await getFileRaw(token, targetPath); }
      catch (e) { throw new Error('读取目标文件失败：' + e.message); }

      if (targetContent !== draftContent) {
        throw new Error('根目录已存在同名文件 ' + targetPath + '，且内容不同');
      }
      // 内容相同 → 跳过 putFile
    }
  } else {
    // 正常路径：写文件
    if (draftContent === null) throw new Error('草稿文件不存在');
    await putFile(
      token,
      targetPath,
      draftContent,
      'Publish: ' + targetPath + ' (by ' + user.username + ')'
    );
  }

  // ---- 6) 写 D1（upsertPage 是 INSERT OR REPLACE，幂等） ----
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

  // ---- 7) 删 drafts.json 记录（幂等；无变化时跳过写） ----
  await safeUpdate(
    token,
    DRAFTS_FILE,
    function (draftsList) {
      var i = draftsList.findIndex(function (d) { return d.path === draftPath; });
      if (i === -1) return null;   // ★ 没变化 → 跳过 GitHub 写入
      draftsList.splice(i, 1);
      return formatJsonArray(draftsList);
    },
    'Remove draft entry: ' + draftPath
  );

  // ---- 8) 删草稿文件（幂等：不存在则跳过） ----
  try {
    const draftMeta = await getFileMeta(token, draftPath);
    if (draftMeta) {
      await deleteFile(token, draftPath, 'Remove draft: ' + draftPath, draftMeta.sha);
    }
  } catch (e) {
    console.warn('[publish-draft] 删草稿文件失败:', e.message);
  }

  // ---- 9) 异步镜像 ----
  if (context) scheduleMirror(token, env, context);

  return { success: true, path: targetFullPath };
}

/** 便捷：从 user 或 D1 读 token */
export async function getTokenForPublish(env) {
  return await getInstallationToken(env);
}