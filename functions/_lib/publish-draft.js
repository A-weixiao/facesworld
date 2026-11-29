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
//
// 合法目标站列表来自 _lib/util.js 的 SUB_SITE_PREFIXES。drafts 表中的
// target_site 在创建时已校验，但手动修改 D1 或异常数据仍可能产生非法
// 值，发布时再次校验并回退至 main。

import { getInstallationToken, getFileRaw, getFileMeta, putFile, deleteFile } from './github.js';
import { getPage, upsertPage, scheduleMirror } from './pages.js';
import { getDraft, deleteDraft, scheduleDraftsMirror } from './drafts.js';
import { formatBeijingDate, SUB_SITE_PREFIXES } from './util.js';
import { cascadePushDown, renameSinglePage } from './page-rename.js';
import { syncBacklinksAfterMove } from '../_lib/sync-backlinks.js';

// 在路径中插入前缀，保持目录结构不变。
//   getArchivedPath('sandbox/xxx.html', 'trimmed-') → 'sandbox/trimmed-xxx.html'
//   getArchivedPath('xxx.html', 'trimmed-') → 'trimmed-xxx.html'
function getArchivedPath(targetPath, prefix) {
  const slashIdx = targetPath.lastIndexOf('/');
  if (slashIdx === -1) return prefix + targetPath;
  return targetPath.slice(0, slashIdx + 1) + prefix + targetPath.slice(slashIdx + 1);
}

function resolveTargetSite(rawTarget) {
  const t = String(rawTarget || 'main');
  if (t === 'main') return 'main';
  if (SUB_SITE_PREFIXES.indexOf(t) !== -1) return t;
  console.warn('[publish-draft] 非法目标站，回退至 main:', t);
  return 'main';
}

export async function publishDraft(env, token, draftPath, user, context) {
  if (
    /^drafts\/[a-z0-9-]+\.css\.html$/i.test(draftPath) ||
    /^drafts\/theme_[a-z0-9-]+\.html$/i.test(draftPath)
  ) {
    return await publishTheme(env, token, draftPath, user, context);
  }

  const record = await getDraft(env, draftPath);

  if (!record) {
    const rawName = draftPath.replace(/^drafts\//, '');
    // 编辑副本的命名是 base_edit_<uniq>.html（见 api/edit-copy.js 的
    // `baseName + '_edit_' + uniq + ext`，uniq 是 12 位十六进制短串）。
    //
    // 这里原先写成 `-edit-\d+` —— 连字符 + 纯数字，与实际命名两处都不符，
    // 于是 rec 为 null 时的恢复逻辑永远认不出编辑副本，baseName 保留了
    // `_edit_xxxx` 后缀，后面遍历所有目标目录都找不到对应文件，用户看到
    // 的是一句"找不到该草稿"。与下面 :87 的正常路径用的是同一套正则。
    const editMatch = rawName.match(/^(.+)_edit_[a-z0-9]+\.html?$/i);
    const baseName = editMatch ? editMatch[1] + '.html' : rawName;

    // record 为 null 时无法确定目标站，遍历所有可能的目标目录尝试恢复。
    // 主站根目录、sandbox、download、admin、other 都试一遍。
    const possiblePrefixes = ['', 'sandbox/', 'download/', 'admin/', 'other/'];
    let foundPath = null;

    for (let i = 0; i < possiblePrefixes.length; i++) {
      const checkName = possiblePrefixes[i] + baseName;
      const targetMetaCheck = await getFileMeta(token, checkName);
      if (targetMetaCheck) {
        const pageRec = await getPage(env, checkName);
        if (pageRec) {
          foundPath = checkName;
          break;
        }
      }
    }

    if (foundPath) {
      return {
        success: true,
        path: '/' + foundPath,
        resumed: true,
        // 只有编辑副本才是"覆盖"语义；用（已修正的）editMatch 判断，
        // 不能像原先那样拿一个永远不成立的变量决定是否覆盖。
        overwrite: !!editMatch,
      };
    }

    throw new Error('找不到该草稿，且未在任何目标站中发现残留的已发布文件。');
  }
  if (record.authorId == null) throw new Error('草稿缺少 authorId');

  const rawName = draftPath.replace(/^drafts\//, '');
  const editMatch = rawName.match(/^(.+)_edit_[a-z0-9]+\.html$/i);
  const isEditCopy = !!editMatch;

  const fileName = isEditCopy ? editMatch[1] + '.html' : rawName;

  // 目标站由草稿记录决定。非法值回退至 main。
  const targetSite = resolveTargetSite(record.target);
  const targetPrefix = targetSite === 'main' ? '' : targetSite + '/';
  const targetPath = targetPrefix + fileName;
  const targetFullPath = '/' + targetPath;

  const targetMeta = await getFileMeta(token, targetPath);
  const draftContent = await getFileRaw(token, draftPath);

  if (targetMeta) {
    if (draftContent === null) {
      // 草稿文件已被删除，视为写入已完成，跳过
    } else {
      let targetContent = null;
      try {
        targetContent = await getFileRaw(token, targetPath);
      } catch (e) {
        throw new Error('读取目标文件失败：' + e.message);
      }

      if (targetContent === draftContent) {
        // 内容相同，跳过 putFile
      } else if (isEditCopy) {
        await putFile(
          token,
          targetPath,
          draftContent,
          'Update: ' + targetPath + ' (edit copy by ' + user.username + ')',
          targetMeta.sha,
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
      'Publish: ' + targetPath + ' (by ' + user.username + ')',
    );
  }

  if (isEditCopy && targetMeta) {
    const existingPage = await getPage(env, targetPath);

    if (existingPage) {
      let cleanTitle = String(record.title || '').replace(/（编辑副本）\s*$/, '');
      if (!cleanTitle) cleanTitle = existingPage.title || targetPath;

      await upsertPage(env, {
        path: targetFullPath,
        title: cleanTitle,
        tags:
          Array.isArray(record.tags) && record.tags.length ? record.tags : existingPage.tags || [],
        author: existingPage.author,
        authorId: existingPage.authorId,
        date: existingPage.date,
        coAuthors: existingPage.coAuthors || [],
        moveVotes: existingPage.moveVotes || [],
        moveVoteTarget: existingPage.moveVoteTarget || null,
        allowMoveByAdmin: existingPage.allowMoveByAdmin || false,
        lastMovedAt: existingPage.lastMovedAt || 0,
      });
    } else {
      let currentAuthor2 = record.author;
      try {
        const uRow = await env.DB.prepare('SELECT username FROM users WHERE id = ?')
          .bind(record.authorId)
          .first();
        if (uRow && uRow.username) currentAuthor2 = uRow.username;
      } catch (e) {}

      await upsertPage(env, {
        path: targetFullPath,
        title: String(record.title || '').replace(/（编辑副本）\s*$/, '') || targetPath,
        tags: record.tags || [],
        author: currentAuthor2,
        authorId: record.authorId,
        date: record.date || formatBeijingDate(),
      });
    }
  } else {
    let currentAuthor = record.author;
    try {
      const uRow = await env.DB.prepare('SELECT username FROM users WHERE id = ?')
        .bind(record.authorId)
        .first();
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
      date: record.date || formatBeijingDate(),
    });

    // 归档降级统一在下面那段做（用连字符前缀）。
    //
    // 这里曾经还有一份用下划线的副本（'trimmed_' + path / 'old_' + path），
    // 与仓库里真实的 trimmed-hub.html / old-hub.html 对不上，而且和下面
    // 那段连字符版本**同一件事写了两遍** —— 两份都执行，第一次永远探测
    // 不到文件、第二次才生效，等于每次发布都白跑一轮 GitHub 请求。
  }

  if (!isEditCopy) {
    try {
      // 前缀必须加在目录之后、文件名之前
      // 例如 sandbox/xxx.html → sandbox/trimmed-xxx.html
      const trimmedPath = getArchivedPath(targetPath, 'trimmed-');
      const trimmedMeta = await getFileMeta(token, trimmedPath);

      if (trimmedMeta) {
        const oldPath = getArchivedPath(targetPath, 'old-');
        await cascadePushDown(token, env, oldPath);
        await renameSinglePage(token, env, trimmedPath, oldPath);

        // 归档也是一次"页面路径变了"，反链必须跟着改。
        //
        // 这段原先是连同下划线副本一起被删的 —— 那条同步调用只存在于
        // 被删掉的副本里，差点把功能一起删掉。这里保留它，并延后 2 秒执行
        // （GitHub 的 contents API 有延迟，立即读旧路径会读到未提交状态）。
        if (context && typeof context.waitUntil === 'function') {
          context.waitUntil(
            (async () => {
              try {
                await new Promise(function (r) {
                  setTimeout(r, 2000);
                });
                await syncBacklinksAfterMove(token, env, trimmedPath, oldPath, context);
              } catch (e) {
                console.warn('[publish-draft] 反链同步失败:', e.message);
              }
            })(),
          );
        }
      }
    } catch (e) {
      console.warn('[publish-draft] 归档降级失败:', e.message);
    }
  }

  try {
    const draftMeta = await getFileMeta(token, draftPath);
    if (draftMeta) {
      await deleteFile(token, draftPath, 'Remove draft: ' + draftPath, draftMeta.sha);
    }
  } catch (e) {
    console.warn('[publish-draft] 删草稿文件失败:', e.message);
  }

  await deleteDraft(env, draftPath);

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
      })(),
    );
  }

  if (!isEditCopy && context && typeof context.waitUntil === 'function') {
    context.waitUntil(
      (async function () {
        try {
          const followers = await env.DB.prepare(
            'SELECT follower_id FROM user_follows WHERE followee_id = ?',
          )
            .bind(record.authorId)
            .all();

          const ids = (followers.results || []).map(function (r) {
            return r.follower_id;
          });
          if (!ids.length) return;

          const recipients = ids.filter(function (id) {
            return id !== user.id;
          });
          if (!recipients.length) return;

          const { sendMessage } = await import('./messages.js');

          const title = record.title || targetPath;
          const url = '/' + targetPath;
          const msg =
            '你关注的 ' +
            user.username +
            ' 发布了新页面：\n\n' +
            '《' +
            title +
            '》\n\n' +
            '查看：' +
            url;

          for (let i = 0; i < recipients.length; i++) {
            context.waitUntil(sendMessage(env, recipients[i], msg, null));
          }
        } catch (e) {
          console.warn('[publish-draft] 通知关注者失败:', e.message);
        }
      })(),
    );
  }

  return {
    success: true,
    path: targetFullPath,
    overwrite: isEditCopy && !!targetMeta,
    originalPath: targetFullPath,
  };
}

export async function getTokenForPublish(env) {
  return await getInstallationToken(env);
}

function parseThemeMeta(cssContent) {
  const meta = { image: '', category: '', desc: '', title: '', subtitle: '' };
  const re = /@theme-(image|category|desc|title|subtitle):\s*([^\n]*)/g;
  let m;
  while ((m = re.exec(cssContent)) !== null) {
    meta[m[1]] = m[2].trim();
  }
  return meta;
}

function extractThemeId(draftPath) {
  const m = draftPath.match(/^drafts\/(?:theme_)?([a-z0-9-]+)(?:\.css)?\.html?$/i);
  return m ? m[1] : null;
}

async function publishTheme(env, token, draftPath, user, context) {
  const themeId = extractThemeId(draftPath);
  if (!themeId) throw new Error('无法从路径提取主题 ID');

  const cssDraftPath = 'drafts/' + themeId + '.css';
  const previewDraftPath = 'drafts/' + themeId + '.css.html';
  const showcaseDraftPath = 'drafts/theme_' + themeId + '.html';

  const cssFinalPath = 'css/' + themeId + '.css';
  const showcaseFinalPath = 'theme_' + themeId + '.html';

  const cssContent = await getFileRaw(token, cssDraftPath);
  if (cssContent === null) throw new Error('找不到板式 CSS 文件');

  const meta = parseThemeMeta(cssContent);
  if (!meta.title) throw new Error('板式 CSS 缺少 @theme-title');

  const cssMeta = await getFileMeta(token, cssFinalPath);
  if (cssMeta) {
    await putFile(
      token,
      cssFinalPath,
      cssContent,
      'Update theme css: ' + themeId + ' (by ' + user.username + ')',
      cssMeta.sha,
    );
  } else {
    await putFile(
      token,
      cssFinalPath,
      cssContent,
      'Publish theme css: ' + themeId + ' (by ' + user.username + ')',
    );
  }

  const showcaseContent = await getFileRaw(token, showcaseDraftPath);
  if (showcaseContent === null) throw new Error('找不到版式展示页');

  // 将草稿阶段的 CSS 链接替换为正式路径
  const finalShowcaseContent = showcaseContent.replace(
    `href="/drafts/${themeId}.css"`,
    `href="/css/${themeId}.css"`,
  );

  const showcaseMeta = await getFileMeta(token, showcaseFinalPath);
  if (showcaseMeta) {
    await putFile(
      token,
      showcaseFinalPath,
      finalShowcaseContent,
      'Update theme showcase: ' + themeId + ' (by ' + user.username + ')',
      showcaseMeta.sha,
    );
  } else {
    await putFile(
      token,
      showcaseFinalPath,
      finalShowcaseContent,
      'Publish theme showcase: ' + themeId + ' (by ' + user.username + ')',
    );
  }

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
    lastMovedAt: 0,
  });

  for (const p of [cssDraftPath, previewDraftPath, showcaseDraftPath]) {
    try {
      const m = await getFileMeta(token, p);
      if (m) await deleteFile(token, p, 'Remove theme draft: ' + p, m.sha);
    } catch (e) {
      console.warn('[publish-theme] 删草稿文件失败:', p, e.message);
    }
  }

  await deleteDraft(env, previewDraftPath);
  await deleteDraft(env, showcaseDraftPath);

  try {
    await env.DB.prepare('DELETE FROM draft_reviews WHERE draft_path IN (?, ?)')
      .bind(previewDraftPath, showcaseDraftPath)
      .run();
  } catch (e) {
    console.warn('[publish-theme] 清 draft_reviews 失败:', e.message);
  }

  if (context) {
    scheduleMirror(token, env, context);
    scheduleDraftsMirror(token, env, context);
  }

  return {
    success: true,
    path: '/' + showcaseFinalPath,
    type: 'theme',
    themeId: themeId,
  };
}
