// 将草稿发布为正式页面
// 依赖：github.js / pages.js / drafts.js / page-rename.js / util.js
//
// 两类草稿的发布路径不同：
//   普通草稿        新建 /<target>/<name>.html
//   编辑副本        覆盖原页面，保留原页面的 author / date / coAuthors，
//                   以及原页面上的评论与评分
//
// 目标站由 drafts.target_site 决定。main 写根目录，其余写对应前缀
// 目录（sandbox/、download/、admin/、other/）。编辑副本暂不支持
// 子站——edit-copy 流程只从主站页面创建，target 恒为 main。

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
  // 板式草稿走独立分支。仅匹配两种真实板式路径：
  //   drafts/xxx.css.html   预览页
  //   drafts/theme-xxx.html 展示页
  // 普通草稿与编辑副本均不命中。
  if (/^drafts\/[a-z0-9-]+\.css\.html$/i.test(draftPath) ||
      /^drafts\/theme-[a-z0-9-]+\.html$/i.test(draftPath)) {
    return await publishTheme(env, token, draftPath, user, context);
  }

  const record = await getDraft(env, draftPath);

  if (!record) {
    // 草稿记录缺失时可能是上次已发布完成（D1 记录已删）。检查目标
    // 文件是否存在，以判断是否为部分成功的状态。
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
      // 目标文件存在但 pages 表无记录，属部分成功状态。草稿记录已
      // 不存在，无法恢复元数据（title / tags / author）。向调用方
      // 返回明确的处理方向。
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

  // 目标站由草稿记录决定。main 写根目录，其余写对应前缀。
  // 编辑副本的 record.target 恒为 main——edit-copy 流程只从主站页面
  // 创建，暂不支持子站。
  const targetSite = record.target || 'main';
  const targetPrefix = (targetSite === 'main') ? '' : (targetSite + '/');
  const targetPath = targetPrefix + fileName;
  const targetFullPath = '/' + targetPath;

  const targetMeta = await getFileMeta(token, targetPath);
  const draftContent = await getFileRaw(token, draftPath);

  // 写入根目录或子站目录的 HTML 文件
  if (targetMeta) {
    if (draftContent === null) {
      // 草稿文件已被删除，视为写入已完成，跳过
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
        throw new Error('目标目录已存在同名文件 ' + targetPath + '，且内容不同');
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
    // 编辑副本保留原页面的元数据（author / authorId / date / coAuthors）
    const existingPage = await getPage(env, targetPath);

    if (existingPage) {
      // 去掉"（编辑副本）"后缀
      let cleanTitle = String(record.title || '').replace(/（编辑副本）\s*$/, '');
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
      // 目标无 page 记录（异常状态）时按新建处理。以 authorId 查询
      // 当前用户名，覆盖草稿快照。
      let currentAuthor2 = record.author;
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
    // 普通草稿：新建页面。以 authorId 查询当前用户名，覆盖快照。
    let currentAuthor = record.author;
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

    // 迁移草稿评论至正式页面路径。仅普通草稿需要执行。
    // 编辑副本的评论挂在自身路径下，不迁移。
    if (!isEditCopy) {
      try {
        const r = await env.DB.prepare(
          'UPDATE forum_comments SET path = ? WHERE path = ?'
        ).bind(targetFullPath, '/' + draftPath).run();
        const moved = (r.meta && r.meta.changes) || 0;
        if (moved > 0) {
          console.log('[publish-draft] 迁移评论 ' + moved + ' 条：' +
            '/' + draftPath + ' → ' + targetFullPath);
        }
      } catch (e) {
        console.warn('[publish-draft] 评论迁移失败:', e.message);
      }
    }
  }

  // 归档降级，仅普通草稿执行。编辑副本不触发：原页面本来就存在，
  // 降级逻辑会与其归档产生冲突。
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

  // 删除草稿文件
  try {
    const draftMeta = await getFileMeta(token, draftPath);
    if (draftMeta) {
      await deleteFile(token, draftPath, 'Remove draft: ' + draftPath, draftMeta.sha);
    }
  } catch (e) {
    console.warn('[publish-draft] 删草稿文件失败:', e.message);
  }

  // 删除草稿记录。此处位于所有 GitHub 操作之后——前面任一步失败时
  // 草稿记录仍存在，重试可完整走完流程。若置于最前，会丢失"要发布
  // 什么"的源数据。
  await deleteDraft(env, draftPath);

  // 异步执行镜像与反链重建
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

  // 通知关注者。仅新页面触发，编辑副本不通知。
  if (!isEditCopy && context && typeof context.waitUntil === 'function') {
    context.waitUntil((async function () {
      try {
        const followers = await env.DB.prepare(
          'SELECT follower_id FROM user_follows WHERE followee_id = ?'
        ).bind(record.authorId).all();

        const ids = (followers.results || []).map(function (r) { return r.follower_id; });
        if (!ids.length) return;

        // 排除作者本人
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
          context.waitUntil(sendMessage(env, recipients[i], msg, null));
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

// 从 CSS 注释头解析板式元数据，格式：
//   /* ... @theme-image: xxx ... */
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
//   drafts/theme-moonlight     → moonlight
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

  // 1. 读取 CSS 草稿
  const cssContent = await getFileRaw(token, cssDraftPath);
  if (cssContent === null) throw new Error('找不到板式 CSS 文件');

  const meta = parseThemeMeta(cssContent);
  if (!meta.title) throw new Error('板式 CSS 缺少 @theme-title');

  // 2. 写入 css/ 目录
  const cssMeta = await getFileMeta(token, cssFinalPath);
  if (cssMeta) {
    await putFile(token, cssFinalPath, cssContent,
      'Update theme css: ' + themeId + ' (by ' + user.username + ')', cssMeta.sha);
  } else {
    await putFile(token, cssFinalPath, cssContent,
      'Publish theme css: ' + themeId + ' (by ' + user.username + ')');
  }

  // 3. 读取展示页草稿，写入根目录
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

  // 4. 写 pages 表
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

  // 5. 删除三个草稿文件
  for (const p of [cssDraftPath, previewDraftPath, showcaseDraftPath]) {
    try {
      const m = await getFileMeta(token, p);
      if (m) await deleteFile(token, p, 'Remove theme draft: ' + p, m.sha);
    } catch (e) {
      console.warn('[publish-theme] 删草稿文件失败:', p, e.message);
    }
  }

  // 6. 删除 drafts 表记录
  await deleteDraft(env, previewDraftPath);
  await deleteDraft(env, showcaseDraftPath);

  // 7. 清除 draft_reviews 记录
  try {
    await env.DB.prepare(
      'DELETE FROM draft_reviews WHERE draft_path IN (?, ?)'
    ).bind(previewDraftPath, showcaseDraftPath).run();
  } catch (e) {
    console.warn('[publish-theme] 清 draft_reviews 失败:', e.message);
  }

  // 8. 异步镜像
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