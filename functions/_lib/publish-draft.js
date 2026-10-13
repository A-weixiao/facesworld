// 把草稿发布为正式页面
// 普通草稿 → 新建 /xxx.html
// 编辑副本（xxx-edit-{ts}.html）→ 覆盖 /xxx.html，保留原页面的 author/date/coAuthors/评论/评分

import {
  getInstallationToken, getFileRaw, getFileMeta, putFile, deleteFile
} from './github.js';
import { getPage, upsertPage, scheduleMirror } from './pages.js';
import { getDraft, deleteDraft, scheduleDraftsMirror } from './drafts.js';
import { formatBeijingDate } from './util.js';
import {
  cascadePushDown, renameSinglePage
} from './page-rename.js';

export async function publishDraft(env, token, draftPath, user, context) {
  // 板式草稿走独立分支
  // 只匹配两种真实板式路径：
  //   drafts/xxx.css.html   （预览页）
  //   drafts/theme-xxx （展示页）
  // 普通草稿 drafts/xxx 和编辑副本 drafts/xxx 都不能命中
  if (/^drafts\/[a-z0-9-]+\.css\.html$/i.test(draftPath) ||
      /^drafts\/theme-[a-z0-9-]+\.html$/i.test(draftPath)) {
    return await publishTheme(env, token, draftPath, user, context);
  }

  const record = await getDraft(env, draftPath);

  if (!record) {
    // 可能上次已发布完成（D1 记录已删）；检查目标文件是否存在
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
      // 目标文件存在但 pages 表无记录 —— 罕见的部分成功状态。
      // 草稿记录已不存在，无法自动恢复元数据（title/tags/author）。
      // 给审核员一个明确的处理方向，而不是只说"找不到草稿"。
      throw new Error(
        '目标文件 ' + checkName + ' 已存在，但 pages 表缺少记录。' +
        '上次发布可能只完成了一半。请人工处理：' +
        '删除 ' + checkName + ' 后重新提交草稿，或在 GitHub 上检查该文件。'
      );
    }
    throw new Error('找不到该草稿');
  }
  if (record.authorId == null) throw new Error('草稿缺少 authorId');

  const rawName = draftPath.replace(/^drafts\//, '');
  const editMatch = rawName.match(/^(.+)-edit-\d+\.html?$/i);
  const isEditCopy = !!editMatch;

  const fileName = isEditCopy ? editMatch[1] + '.html' : rawName;
  const targetPath = fileName;
  const targetFullPath = '/' + targetPath;

  const targetMeta = await getFileMeta(token, targetPath);
  const draftContent = await getFileRaw(token, draftPath);

  // 写根目录 HTML
  if (targetMeta) {
    if (draftContent === null) {
      // 草稿文件已被删 → 视为写文件已完成，跳过
    } else {
      let targetContent = null;
      try { targetContent = await getFileRaw(token, targetPath); }
      catch (e) { throw new Error('读取目标文件失败：' + e.message); }

      if (targetContent === draftContent) {
        // 内容相同，跳过 putFile
      } else if (isEditCopy) {
        // 编辑副本允许覆盖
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
    if (draftContent === null) throw new Error('草稿文件不存在');
    await putFile(
      token,
      targetPath,
      draftContent,
      'Publish: ' + targetPath + ' (by ' + user.username + ')'
    );
  }

  // 写 pages 表
  if (isEditCopy && targetMeta) {
    // 编辑副本保留原页面的元数据（author/authorId/date/coAuthors）
    const existingPage = await getPage(env, targetPath);

    if (existingPage) {
      // 去掉"（编辑副本）"后缀
      let cleanTitle = String(record.title || '').replace(/（编辑副本）\s*$/, '');
      if (!cleanTitle) cleanTitle = existingPage.title || targetPath;

      // 过滤标签：只保留 pages 表已存在的
      const rawTags = (Array.isArray(record.tags) && record.tags.length)
        ? record.tags
        : (existingPage.tags || []);
      const safeTags = await filterExistingTags(env, rawTags);

      await upsertPage(env, {
        path: targetFullPath,
        title: cleanTitle,
        tags: safeTags,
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
      // 目标无 page 记录（异常）→ 走新建
      let currentAuthor2 = record.author;
      try {
        const uRow = await env.DB.prepare(
          'SELECT username FROM users WHERE id = ?'
        ).bind(record.authorId).first();
        if (uRow && uRow.username) currentAuthor2 = uRow.username;
      } catch (e) {}

      const safeTags2 = await filterExistingTags(env, record.tags || []);
      await upsertPage(env, {
        path: targetFullPath,
        title: String(record.title || '').replace(/（编辑副本）\s*$/, '') || targetPath,
        tags: safeTags2,
        author: currentAuthor2,
        authorId: record.authorId,
        date: record.date || formatBeijingDate()
      });
    }
  } else {
    // 普通草稿：新建
    let currentAuthor = record.author;
    try {
      const uRow = await env.DB.prepare(
        'SELECT username FROM users WHERE id = ?'
      ).bind(record.authorId).first();
      if (uRow && uRow.username) currentAuthor = uRow.username;
    } catch (e) {
      console.warn('[publish-draft] 查当前用户名失败:', e.message);
    }

    // 过滤标签：只保留 pages 表已存在的
    const safeTags = await filterExistingTags(env, record.tags || []);

    await upsertPage(env, {
      path: targetFullPath,
      title: record.title,
      tags: safeTags,
      author: currentAuthor,
      authorId: record.authorId,
      date: record.date || formatBeijingDate()
    });
  }

  // 归档降级（仅普通草稿）
  // 编辑副本不触发 —— 原页面本来就存在，降级逻辑会和它的归档冲突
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

  // 删草稿文件
  try {
    const draftMeta = await getFileMeta(token, draftPath);
    if (draftMeta) {
      await deleteFile(token, draftPath, 'Remove draft: ' + draftPath, draftMeta.sha);
    }
  } catch (e) {
    console.warn('[publish-draft] 删草稿文件失败:', e.message);
  }

  // 删草稿记录 —— 放在所有 GitHub 操作之后。
  // 前面任何一步失败，草稿记录仍然存在，重试时能重新走完整流程；
  // 若把这一步放到最前，会丢失"要发布什么"的源数据。
  await deleteDraft(env, draftPath);

  // 异步：镜像 + 反链
  if (context) {
    scheduleMirror(token, env, context);
    scheduleDraftsMirror(token, env, context);

    context.waitUntil(
      (async function() {
        try {
          const { rebuildBacklinks } = await import('./backlinks.js');
          await rebuildBacklinks(token, env);
        } catch (e) {
          console.error('[publish-draft] 反链重算失败:', e.message);
        }
      })()
    );
  }

  // 通知关注者（仅新页面，编辑副本不通知）
  if (!isEditCopy && context && typeof context.waitUntil === 'function') {
    context.waitUntil((async function () {
      try {
        const followers = await env.DB.prepare(
          'SELECT follower_id FROM user_follows WHERE followee_id = ?'
        ).bind(record.authorId).all();

        const ids = (followers.results || []).map(function (r) { return r.follower_id; });
        if (!ids.length) return;

        // 避免给自己发通知
        const recipients = ids.filter(function (id) { return id !== user.id; });
        if (!recipients.length) return;

        const { sendMessage } = await import('./messages.js');

        const title = record.title || targetPath;
        const url = '/' + targetPath;
        const msg =
          '你关注的 ' + user.username + ' 发布了新页面：\n\n' +
          '《' + title + '》\n\n' +
          '查看：' + url;

        for (let i = 0; i < recipients.length; i++) {
          await sendMessage(env, recipients[i], msg, null);
        }
      } catch (e) {
        console.warn('[publish-draft] 通知关注者失败:', e.message);
      }
    })());
  }

  return {
    success: true,
    path: targetFullPath,
    overwrite: isEditCopy && !!targetMeta,
    originalPath: targetFullPath
  };
}

export async function getTokenForPublish(env) {
  return await getInstallationToken(env);
}

// 从 CSS 注释头解析元数据
// 格式：/* ... @theme-image: xxx ... */
function parseThemeMeta(cssContent) {
  const meta = { image: '', category: '', desc: '', title: '', subtitle: '' };
  const re = /@theme-(image|category|desc|title|subtitle):\s*([^\n]*)/g;
  let m;
  while ((m = re.exec(cssContent)) !== null) {
    meta[m[1]] = m[2].trim();
  }
  return meta;
}

// 从草稿路径提取 themeId
//   drafts/moonlight.css.html  → moonlight
//   drafts/theme-moonlight → moonlight
function extractThemeId(draftPath) {
  const m = draftPath.match(/^drafts\/(?:theme-)?([a-z0-9-]+)(?:\.css)?\.html$/i);
  return m ? m[1] : null;
}

async function publishTheme(env, token, draftPath, user, context) {
  const themeId = extractThemeId(draftPath);
  if (!themeId) throw new Error('无法从路径提取主题 ID');

  const cssDraftPath      = 'drafts/' + themeId + '.css';
  const previewDraftPath  = 'drafts/' + themeId + '.css.html';
  const showcaseDraftPath = 'drafts/theme-' + themeId + '.html';

  const cssFinalPath      = 'css/' + themeId + '.css';
  const showcaseFinalPath = 'theme-' + themeId + '.html';

  // ---- 1. 读 CSS 草稿 ----
  const cssContent = await getFileRaw(token, cssDraftPath);
  if (cssContent === null) throw new Error('找不到板式 CSS 文件');

  const meta = parseThemeMeta(cssContent);
  if (!meta.title) throw new Error('板式 CSS 缺少 @theme-title');

  // ---- 2. 写 CSS 到 css/ ----
  const cssMeta = await getFileMeta(token, cssFinalPath);
  if (cssMeta) {
    await putFile(token, cssFinalPath, cssContent,
      'Update theme css: ' + themeId + ' (by ' + user.username + ')', cssMeta.sha);
  } else {
    await putFile(token, cssFinalPath, cssContent,
      'Publish theme css: ' + themeId + ' (by ' + user.username + ')');
  }

  // ---- 3. 读展示页草稿，写根目录 ----
  const showcaseContent = await getFileRaw(token, showcaseDraftPath);
  if (showcaseContent === null) throw new Error('找不到板式展示页');

  const showcaseMeta = await getFileMeta(token, showcaseFinalPath);
  if (showcaseMeta) {
    await putFile(token, showcaseFinalPath, showcaseContent,
      'Update theme showcase: ' + themeId + ' (by ' + user.username + ')', showcaseMeta.sha);
  } else {
    await putFile(token, showcaseFinalPath, showcaseContent,
      'Publish theme showcase: ' + themeId + ' (by ' + user.username + ')');
  }

  // ---- 4. 写 pages 表 ----
  const tags = ['功能', '板式'];
  if (meta.category) tags.push(meta.category);

  await upsertPage(env, {
    path: '/' + showcaseFinalPath,
    title: meta.title + '板式',
    tags: tags,
    author: user.username,
    authorId: user.id,
    date: formatBeijingDate(),
    coAuthors: [],
    moveVotes: [],
    moveVoteTarget: null,
    allowMoveByAdmin: false,
    lastMovedAt: 0
  });

  // ---- 5. 删三个草稿文件 ----
  for (const p of [cssDraftPath, previewDraftPath, showcaseDraftPath]) {
    try {
      const m = await getFileMeta(token, p);
      if (m) await deleteFile(token, p, 'Remove theme draft: ' + p, m.sha);
    } catch (e) {
      console.warn('[publish-theme] 删草稿文件失败:', p, e.message);
    }
  }

  // ---- 6. 删 drafts 表记录 ----
  await deleteDraft(env, previewDraftPath);
  await deleteDraft(env, showcaseDraftPath);

  // ---- 7. 清 draft_reviews ----
  try {
    await env.DB.prepare(
      'DELETE FROM draft_reviews WHERE draft_path IN (?, ?)'
    ).bind(previewDraftPath, showcaseDraftPath).run();
  } catch (e) {
    console.warn('[publish-theme] 清 draft_reviews 失败:', e.message);
  }

  // ---- 8. 异步镜像 ----
  if (context) {
    scheduleMirror(token, env, context);
    scheduleDraftsMirror(token, env, context);
  }

  return {
    success: true,
    path: '/' + showcaseFinalPath,
    type: 'theme',
    themeId: themeId
  };
}

// 过滤标签：只保留 pages 表里已经出现过的
// 防止作者通过"沙盒站创建草稿 → 提交审核 → 发布"绕过标签审核
async function filterExistingTags(env, tags) {
  if (!Array.isArray(tags) || !tags.length) return [];
  const TAG_CHAR_RE = /^[\u4e00-\u9fa5a-zA-Z0-9_\-]+$/;
  const MAX_TAG_LENGTH = 30;
  const out = [];
  for (let i = 0; i < tags.length; i++) {
    const t = tags[i];
    if (!t) continue;
    // 字符白名单 + 长度校验（防止绕过沙盒 UI 直接调 API 塞非法标签）
    if (t.length > MAX_TAG_LENGTH) continue;
    if (!TAG_CHAR_RE.test(t)) continue;
    try {
      const row = await env.DB.prepare(
        "SELECT 1 FROM pages WHERE tags LIKE ? LIMIT 1"
      ).bind('%"' + t + '"%').first();
      if (row) out.push(t);
    } catch (e) {
      console.warn('[publish-draft] 标签查询失败:', t, e.message);
    }
  }
  return out;
}