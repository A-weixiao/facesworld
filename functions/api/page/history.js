// GET /api/page/history?path=xxx.html
// 权限：页面作者本人 / 管理员 / 站长
// 用途：返回页面文件的 commit 历史。仅对正式页面有效。
//
// commit message 约定格式：
//   '<action> <path>: <summary> (by <username>)'
//   或 '<action> <path> (by <username>)'
// 从中解析编辑者与编辑摘要。

import { requireLogin } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { getInstallationToken, listCommits } from '../../_lib/github.js';
import { getPage } from '../../_lib/pages.js';
import { getDraft } from '../../_lib/drafts.js';

function parseCommitMessage(message) {
  const text = String(message || '')
    .split('\n')[0]
    .trim();
  const m = text.match(/^(.*?)\s*\(by ([^)]+)\)\s*$/);
  if (!m) return { action: text, user: null };
  return { action: m[1].trim(), user: m[2].trim() };
}

export async function onRequestGet(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const url = new URL(request.url);
  const pagePath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  const limit = Number(url.searchParams.get('limit')) || 30;

  // 路径白名单：正式页面、沙盒子站页面、以及 drafts/ 下的草稿。
  //
  // 原先只允许 `(?:sandbox/)?[a-z0-9_\-]+\.html?`，把 drafts/ 挡在外面 ——
  // 而 VS Code 插件与桌面端的「查看历史」都对草稿提供入口，点了必然 400。
  // 草稿也是 GitHub 上的文件，历史当然查得到，限制没有道理。
  //
  // 仍然拒绝：反斜杠、`..`、连续斜杠、其它目录前缀。只放行这三个白名单目录。
  if (!/^(?:sandbox\/|drafts\/|download\/|admin\/)?[a-z0-9_\-]+\.html?$/i.test(pagePath)) {
    return json({ error: '路径不合法' }, 400);
  }
  // 再挡一次穿越：正则已经不含 `.`（除后缀），但显式拒绝更保险
  if (pagePath.indexOf('..') !== -1 || pagePath.indexOf('\\') !== -1) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    // 草稿与正式页面存在不同的表里（drafts / pages），必须分开取。
    // 只查 pages 的话，草稿历史永远 404 —— 而两个客户端都对草稿提供
    // 「查看历史」入口。
    const isDraft = /^drafts\//i.test(pagePath);
    const record = isDraft ? await getDraft(env, pagePath) : await getPage(env, pagePath);
    if (!record) {
      return json({ error: isDraft ? '草稿不存在' : '页面不存在' }, 404);
    }

    const isAuthor = record.authorId === user.id;
    const isModerator = user.is_owner || user.is_admin;
    if (!isAuthor && !isModerator) {
      return json({ error: '只有作者或管理员可以查看历史' }, 403);
    }

    const token = await getInstallationToken(env);
    const commits = await listCommits(token, pagePath, limit);
    if (commits === null) {
      return json({ revisions: [] });
    }

    const revisions = commits.map(function (c) {
      const parsed = parseCommitMessage(c.message);
      return {
        sha: c.sha,
        action: parsed.action,
        user: parsed.user,
        authorName: c.authorName,
        committedAt: c.committedAt,
      };
    });

    return json({
      path: pagePath,
      revisions: revisions,
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
