// POST /api/rename-page  { path, newTitle?, newPath? }
// 页面作者本人或站长可操作。
// - 只改 newTitle → 直接更新 pages.title + list-names.json
// - 同时改 newPath → GitHub 重命名 + D1 更新 path + 评论/评分跟随 + 反链重建
// - newPath 禁止 trimmed- 或 old- 前缀

import { json, requireLogin, readJsonBody, formatJsonArray } from '../_lib/auth.js';
import {
  getInstallationToken, getFileMeta, getFileRaw, putFile, deleteFile, safeUpdate
} from '../_lib/github.js';
import { getPage, upsertPage, scheduleMirror } from '../_lib/pages.js';

const LIST_NAMES_FILE = 'list-names.json';

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const oldPath = String(body.path || '').trim().replace(/^\//, '');
  const newTitle = typeof body.newTitle === 'string' ? body.newTitle.trim() : null;
  const rawNewPath = typeof body.newPath === 'string' ? body.newPath.trim().replace(/^\//, '') : null;

  if (!/^(?:sandbox\/)?[a-zA-Z0-9_\-\.]+\.html?$/.test(oldPath)) {
    return json({ error: '原路径不合法' }, 400);
  }

  if (newTitle !== null && newTitle.length > 200) {
    return json({ error: '标题不能超过 200 字' }, 400);
  }

  let newPath = null;
  if (rawNewPath !== null && rawNewPath && rawNewPath !== oldPath) {
    // 补 .html 后缀
    let p = rawNewPath;
    if (!/\.html?$/i.test(p)) p += '.html';

    // 如果原路径在 sandbox/ 下，新路径也要在同一目录（不能跨目录移动）
    if (oldPath.indexOf('sandbox/') === 0) {
      if (p.indexOf('/') !== -1) {
        // 用户输入了目录，拒绝
        return json({ error: '沙盒站页面不能跨目录重命名' }, 400);
      }
      p = 'sandbox/' + p;
    }
    if (!/^(?:sandbox\/)?[a-zA-Z0-9_\-\.]+\.html?$/.test(p)) {
      return json({ error: '新路径不合法（只能小写字母、数字、连字符、点）' }, 400);
    }
    // 禁止管理前缀
    const baseName = p.replace(/^sandbox\//, '');
    if (/^(trimmed-|old-)/i.test(baseName)) {
      return json({ error: '文件名称不能以 trimmed- 或 old- 开头' }, 400);
    }
    newPath = p;
  }

  if (newTitle === null && newPath === null) {
    return json({ error: '没有要修改的内容' }, 400);
  }

  try {
    const token = await getInstallationToken(env);
    const page = await getPage(env, oldPath);
    if (!page) return json({ error: '找不到该页面' }, 404);

    if (page.authorId == null) {
      return json({ error: '此页面缺少 authorId' }, 400);
    }
    const isAuthor = page.authorId === user.id;
    const isOwner = user.is_owner === true;
    if (!isAuthor && !isOwner) {
      return json({ error: '只有原作者或站长可以重命名' }, 403);
    }

    // === 情况 1：只改标题 ===
    if (newPath === null) {
      page.title = newTitle;
      await upsertPage(env, page);
      scheduleMirror(token, env, context);
      return json({ success: true, titleOnly: true, title: newTitle });
    }

    // === 情况 2：改文件名（可能同时改标题） ===
    const oldFull = '/' + oldPath;
    const newFull = '/' + newPath;

    const existRec = await getPage(env, newPath);
    if (existRec) return json({ error: '目标文件名已被占用' }, 409);

    const srcMeta = await getFileMeta(token, oldPath);
    if (!srcMeta) return json({ error: '源文件不存在' }, 404);
    const srcContent = await getFileRaw(token, oldPath);
    if (srcContent === null) return json({ error: '源文件读取失败' }, 404);

    const targetMeta = await getFileMeta(token, newPath);
    if (targetMeta) return json({ error: '目标文件已存在' }, 409);

    // 1) 写新文件
    await putFile(
      token,
      newPath,
      srcContent,
      'Rename: ' + oldPath + ' → ' + newPath + ' (by ' + user.username + ')'
    );

    // 2) 更新 D1（原子）
    const updates = [
      env.DB.prepare('UPDATE pages SET path = ? WHERE path = ?').bind(newFull, oldFull),
      env.DB.prepare('UPDATE forum_comments SET path = ? WHERE path = ?').bind(newFull, oldFull),
      env.DB.prepare('UPDATE page_ratings SET path = ? WHERE path = ?').bind(newFull, oldFull)
    ];
    if (newTitle !== null) {
      updates.push(
        env.DB.prepare('UPDATE pages SET title = ? WHERE path = ?').bind(newTitle, newFull)
      );
    }
    await env.DB.batch(updates);

    // 3) 删旧文件
    try {
      await deleteFile(token, oldPath, 'Rename: remove ' + oldPath, srcMeta.sha);
    } catch (e) {
      console.warn('[rename-page] 旧文件删除失败:', e.message);
    }

    // 4) list-names.json 同步
    let namesSynced = true;
    let namesSyncError = null;
    try {
      await safeUpdate(
        token,
        LIST_NAMES_FILE,
        function (arr) {
          if (!Array.isArray(arr)) return arr;
          let changed = false;
          for (let i = 0; i < arr.length; i++) {
            if (arr[i] && arr[i].path === oldFull) {
              arr[i].path = newFull;
              changed = true;
            }
          }
          return changed ? formatJsonArray(arr) : null;
        },
        'Rename list-name: ' + oldPath + ' → ' + newPath
      );
    } catch (e) {
      namesSynced = false;
      namesSyncError = e.message || String(e);
    }

    scheduleMirror(token, env, context);

    // 5) 异步重算反链
    if (context && typeof context.waitUntil === 'function') {
      context.waitUntil(
        (async function () {
          try {
            const { rebuildBacklinks } = await import('../_lib/backlinks.js');
            await rebuildBacklinks(token, env);
          } catch (e) {
            console.error('[rename-page] 反链重算失败:', e.message);
          }
        })()
      );
    }

    return json({
      success: true,
      from: oldPath,
      to: newPath,
      titleChanged: newTitle !== null,
      namesSynced: namesSynced,
      namesSyncError: namesSyncError
    });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}