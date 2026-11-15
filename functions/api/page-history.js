// GET /api/page-history?path=xxx.html
// 权限：页面作者本人 / 管理员 / 站长
// 用途：返回页面文件的 commit 历史。仅对正式页面有效。
//
// commit message 约定格式：
//   '<action> <path>: <summary> (by <username>)'
//   或 '<action> <path> (by <username>)'
// 从中解析编辑者与编辑摘要。

import { json, requireLogin } from '../_lib/auth.js';
import { getInstallationToken, listCommits } from '../_lib/github.js';
import { getPage } from '../_lib/pages.js';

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

  if (!/^(?:sandbox\/)?[a-z0-9_\-]+\.html?$/i.test(pagePath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const record = await getPage(env, pagePath);
    if (!record) return json({ error: '页面不存在' }, 404);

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
    return json({ error: e.message || String(e) }, 500);
  }
}
