// POST /api/page/delete  { path }
// 权限：正式页面仅站长；草稿为作者本人或站长
//
// 路径说明：
//   xxx.html   删除正式页面（HTML 文件、pages 表记录、评论、点赞、评分）
//   drafts/xxx 删除草稿（HTML 文件、drafts 表记录、关联评论与审核记录）
//
// 删除顺序：先删 D1（原子级联），再删 GitHub 文件。
// 反向顺序会在 D1 失败时留下"记录还在、文件已删"的孤儿状态。

import { getUserFromRequest } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { logAction } from '../../_lib/admin-log.js';
import { getInstallationToken, getFileMeta, deleteFile } from '../../_lib/github.js';
import { getPage, scheduleMirror } from '../../_lib/pages.js';
import { removePageIndex } from '../../_lib/search-index.js';
import { removePageLinks } from '../../_lib/backlinks.js';
import { getDraft, deleteDraft, scheduleDraftsMirror } from '../../_lib/drafts.js';
import { checkRateLimit } from '../../_lib/ratelimit.js';

export async function onRequest(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: '请求格式错误' }, 400);
  }

  const rawPath = (body.path || '').trim().replace(/^\//, '');

  const isDraft = /^drafts\/(?:theme_)?[a-z0-9_\-]+(?:\.css|\.html)$/i.test(rawPath);
  const isPage = /^[a-zA-Z0-9_\-\.]+\.html?$/i.test(rawPath);

  if (!isDraft && !isPage) {
    return json({ error: '路径不合法' }, 400);
  }

  // 删除的限流。
  //
  // 一次删除会清掉 HTML 文件、D1 记录、评论、点赞、评分、反链和审核记录，
  // 是最不可逆的写操作。脚本刷这个端点可以把整站内容清空，必须拦。
  const rl = await checkRateLimit(env, 'page-delete:' + user.id, 60 * 1000, 10, context);
  if (!rl.ok) {
    return json({ error: '操作过于频繁，请稍后再试' }, 429);
  }

  try {
    const token = await getInstallationToken(env);

    // 删除草稿
    if (isDraft) {
      const record = await getDraft(env, rawPath);
      if (!record) return json({ error: '找不到该草稿' }, 404);

      if (record.authorId == null) {
        return json({ error: '此草稿缺少 authorId，无法验证作者身份' }, 400);
      }
      const isAuthor = record.authorId === user.id;
      const isOwner = user.is_owner === true;
      if (!isAuthor && !isOwner) {
        return json({ error: '只有草稿作者或站长可以删除' }, 403);
      }

      // 删除顺序与正式页面分支保持一致：先 D1，再 GitHub 文件。
      //
      // 文件头写着"删除顺序：先删 D1（原子级联），再删 GitHub 文件。
      // 反向顺序会在 D1 失败时留下'记录还在、文件已删'的孤儿状态"，
      // 但草稿分支原先恰好是反过来的：:59 先删文件、:67 后删 D1。
      // 于是 D1 删除失败时页面上还挂着一条指向已消失文件的草稿记录，
      // 点进去就是 404，而且用户没有第二次机会把它删掉。
      await deleteDraft(env, rawPath);

      // 清理草稿关联数据：审核记录、评论与点赞、以及反链表
      //
      // page_links 此前漏了：草稿同样能被别的页面链接（沙盒站的草稿列表、
      // 审核讨论里贴的地址），删除后那些 source/target 行会留下死链，
      // 反链面板一直显示"某人链到了一个已经不存在的草稿"。
      //
      // 用 removePageLinks 而不是内联两条 DELETE：它与上面的正式页面分支
      // 共用同一份实现，将来加列（比如软删除标记）只改一处。
      const fullDraftPath = '/' + rawPath;
      try {
        await env.DB.batch([
          env.DB.prepare('DELETE FROM draft_reviews WHERE draft_path = ?').bind(rawPath),
          env.DB.prepare(
            'DELETE FROM forum_likes WHERE comment_id IN (' +
              '  SELECT id FROM forum_comments WHERE path = ?' +
              ')',
          ).bind(fullDraftPath),
          env.DB.prepare('DELETE FROM forum_comments WHERE path = ?').bind(fullDraftPath),
        ]);
      } catch (e) {
        console.warn('[delete-page] 批量清理草稿关联数据失败:', e.message);
      }

      // 反链表单独清：它失败不该连带回滚上面的评论清理，
      // 所以放在独立的 try 里（removePageLinks 内部是一个 batch）。
      try {
        await removePageLinks(env, rawPath);
      } catch (e) {
        console.warn('[delete-page] 清理草稿反链失败:', e.message);
      }

      // D1 已清干净，再删 GitHub 文件。失败只留下一个孤儿 HTML，
      // 无害，仅占用仓库空间。
      const fileMeta = await getFileMeta(token, rawPath);
      if (fileMeta) {
        try {
          await deleteFile(
            token,
            rawPath,
            'Delete draft: ' + rawPath + ' (by ' + user.username + ')',
            fileMeta.sha,
          );
        } catch (e) {
          console.warn('[delete-page] GitHub 文件删除失败（D1 已删）:', rawPath, e.message);
        }
      }

      scheduleDraftsMirror(token, env, context);

      return json({ success: true, deleted: rawPath, type: 'draft' });
    }

    // 删除正式页面，仅站长
    if (!user.is_owner) {
      return json({ error: '只有站长可以删除页面' }, 403);
    }

    const pagePath = rawPath;
    const record = await getPage(env, pagePath);
    if (!record) return json({ error: '找不到该页面记录' }, 404);

    const fullPath = '/' + pagePath;

    // 先删 D1：batch 内部为事务性操作，失败会整体回滚，不会留下半删状态。
    // batch 内顺序：先删引用方 forum_likes，再删被引用方 forum_comments，
    // 最后删 pages 与 page_ratings。SQLite 默认关闭外键约束，该顺序并非
    // 必需，但保留"先删引用方"的写法，未来启用外键时无需调整。
    await env.DB.batch([
      env.DB.prepare('DELETE FROM pages WHERE path = ?').bind(fullPath),
      env.DB.prepare(
        'DELETE FROM forum_likes WHERE comment_id IN (' +
          '  SELECT id FROM forum_comments WHERE path = ?' +
          ')',
      ).bind(fullPath),
      env.DB.prepare('DELETE FROM forum_comments WHERE path = ?').bind(fullPath),
      env.DB.prepare('DELETE FROM page_ratings WHERE path = ?').bind(fullPath),
      // page_links 也要清，而且两侧都要清：
      //   source 侧 —— 这个页面链出去的那些行，页面没了就该消失
      //   target 侧 —— 别的页面链向它的那些行，不清的话反链面板会一直
      //                显示"某人链到了一个已经不存在的页面"
      env.DB.prepare('DELETE FROM page_links WHERE source = ?').bind(fullPath),
      env.DB.prepare('DELETE FROM page_links WHERE target = ?').bind(fullPath),
    ]);

    // D1 已成功后再删 GitHub 文件。失败时仅留下一个孤儿 HTML，
    // 无害，仅占用仓库空间，记录一条日志便于后续清理。
    const fileMeta = await getFileMeta(token, pagePath);
    if (fileMeta) {
      try {
        await deleteFile(
          token,
          pagePath,
          'Delete: ' + pagePath + ' (by ' + user.username + ')',
          fileMeta.sha,
        );
      } catch (e) {
        console.warn('[delete-page] GitHub 文件删除失败（D1 已删）:', pagePath, e.message);
      }
    }

    scheduleMirror(token, env, context);

    // 清理该页面的搜索索引——页面已删，索引留着会把搜索引向 404
    context.waitUntil(
      removePageIndex(env, pagePath).catch(function (e) {
        console.warn('[delete-page] 清理搜索索引失败:', e && e.message);
      }),
    );

    // 异步重算反链
    context.waitUntil(
      (async function () {
        try {
          const { rebuildBacklinks } = await import('../../_lib/backlinks.js');
          await rebuildBacklinks(token, env);
        } catch (e) {
          console.error('[delete-page] 反链重算失败:', e.message);
        }
      })(),
    );

    await logAction(env, user, {
      action: 'page_delete',
      targetType: 'page',
      targetId: pagePath,
      targetName: record.title || pagePath,
    });

    return json({ success: true, deleted: pagePath, type: 'page' });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
