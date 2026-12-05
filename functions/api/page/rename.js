// POST /api/page/rename  { path, newTitle?, newPath? }
// 权限：页面作者本人 / 站长
//
// 只改 newTitle：更新 pages.title
// 同时改 newPath：GitHub 重命名文件 + D1 更新 path + 评论与评分跟随 +
//                 异步重算反链
//
// newPath 禁止以 trimmed- 或 old- 开头。

import { json, requireLogin, readJsonBody } from '../../_lib/auth.js';
import { safeErrorText } from '../../_lib/util.js';
import {
  getInstallationToken,
  getFileMeta,
  getFileRaw,
  putFile,
  deleteFile,
} from '../../_lib/github.js';
import { getPage, upsertPage, scheduleMirror } from '../../_lib/pages.js';
import { syncBacklinksAfterMove } from '../../_lib/sync-backlinks.js';

export async function onRequest(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const oldPath = String(body.path || '')
    .trim()
    .replace(/^\//, '');
  const newTitle = typeof body.newTitle === 'string' ? body.newTitle.trim() : null;
  const rawNewPath =
    typeof body.newPath === 'string' ? body.newPath.trim().replace(/^\//, '') : null;

  if (!/^(?:sandbox\/)?[a-z0-9_\-]+\.html?$/.test(oldPath)) {
    return json({ error: '原路径不合法' }, 400);
  }

  if (newTitle !== null && newTitle.length > 200) {
    return json({ error: '标题不能超过 200 字' }, 400);
  }

  let newPath = null;
  if (rawNewPath !== null && rawNewPath && rawNewPath !== oldPath) {
    // 补全 .html 后缀
    let p = rawNewPath;
    if (!/\.html?$/i.test(p)) p += '.html';

    // 沙盒页面的新路径必须仍在 sandbox/ 目录下，不允许跨目录移动
    if (oldPath.indexOf('sandbox/') === 0) {
      if (p.indexOf('/') !== -1) {
        return json({ error: '沙盒站页面不能跨目录重命名' }, 400);
      }
      p = 'sandbox/' + p;
    }
    if (!/^(?:sandbox\/)?[a-z0-9\-]+\.html?$/.test(p)) {
      return json({ error: '新路径不合法（只能小写字母、数字、连字符）' }, 400);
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

    // 情况一：仅修改标题
    if (newPath === null) {
      page.title = newTitle;
      await upsertPage(env, page);
      scheduleMirror(token, env, context);
      return json({ success: true, titleOnly: true, title: newTitle });
    }

    // 情况二：修改文件名（可能同时修改标题）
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

    // 1. 写入新文件
    await putFile(
      token,
      newPath,
      srcContent,
      'Rename: ' + oldPath + ' → ' + newPath + ' (by ' + user.username + ')',
    );

    // 2. 更新 D1（batch 保证原子性）
    //    评论与评分通过 path 关联页面，需跟随路径变更。
    //
    //    page_links 也要一起改：它存的是 source → target 的出链表，
    //    是 /api/search/backlinks 的数据源。不改的话，改名后表里仍留着旧路径，
    //    反链面板会显示一条指向已不存在页面的死链。
    //    两侧都要改 —— 这个页面既能链出（source），也能被链（target）。
    const updates = [
      env.DB.prepare('UPDATE pages SET path = ? WHERE path = ?').bind(newFull, oldFull),
      env.DB.prepare('UPDATE forum_comments SET path = ? WHERE path = ?').bind(newFull, oldFull),
      env.DB.prepare('UPDATE page_ratings SET path = ? WHERE path = ?').bind(newFull, oldFull),
      env.DB.prepare('UPDATE page_links SET source = ? WHERE source = ?').bind(newFull, oldFull),
      env.DB.prepare('UPDATE page_links SET target = ? WHERE target = ?').bind(newFull, oldFull),
    ];
    if (newTitle !== null) {
      updates.push(
        env.DB.prepare('UPDATE pages SET title = ? WHERE path = ?').bind(newTitle, newFull),
      );
    }
    await env.DB.batch(updates);

    // 3. 删除旧文件。失败时仅留下一个内容相同的孤儿 HTML，
    //    不影响功能。
    try {
      await deleteFile(token, oldPath, 'Rename: remove ' + oldPath, srcMeta.sha);
    } catch (e) {
      console.warn('[rename-page] 旧文件删除失败:', e.message);
    }

    scheduleMirror(token, env, context);

    // 4. 异步修复全站反链链接，并重算反链
    if (context && typeof context.waitUntil === 'function') {
      context.waitUntil(
        (async function () {
          try {
            // 1. 批量修复其他页面中指向旧路径的链接（只产生 1 个 commit）
            const { syncBacklinksAfterMove } = await import('../../_lib/sync-backlinks.js');
            const result = await syncBacklinksAfterMove(token, env, oldPath, newPath);

            if (result.count > 0) {
              console.log(`[rename-page] 已自动修复 ${result.count} 个页面的引用链接。`);
            }

            // 2. 因为路径变了，必须重算反链（更新 json/backlinks.json，又产生 1 个 commit）
            const { rebuildBacklinks } = await import('../../_lib/backlinks.js');
            await rebuildBacklinks(token, env);
          } catch (e) {
            console.error('[rename-page] 反链修复或重算失败:', e.message);
          }
        })(),
      );
    }

    return json({
      success: true,
      from: oldPath,
      to: newPath,
      titleChanged: newTitle !== null,
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
