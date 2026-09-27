// POST /api/rebuild  { type: 'backlinks' | 'drafts-mirror' | 'pages-mirror' }
// 站长专用。手动触发重建。
// 原 rebuild-backlinks.js / rebuild-drafts-mirror.js / rebuild-pages-mirror.js 已合并到此
//
//   backlinks      全量扫描页面 HTML 重算反链
//   drafts-mirror  把 D1 drafts 表 dump 回 drafts.json
//   pages-mirror   把 D1 pages 表 dump 回 pages.json

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken } from '../_lib/github.js';
import { rebuildBacklinks } from '../_lib/backlinks.js';
import { dumpToGitHub as dumpDrafts } from '../_lib/drafts.js';
import { dumpToGitHub as dumpPages } from '../_lib/pages.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);
  if (!user.is_owner) return json({ error: '只有站长可以执行' }, 403);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const type = String(body.type || '').trim();

  try {
    const token = await getInstallationToken(env);

    if (type === 'backlinks') {
      return json(await rebuildBacklinks(token, env));
    }

    if (type === 'drafts-mirror') {
      const result = await dumpDrafts(token, env);
      return json({ success: true, type: 'drafts-mirror', count: result.count });
    }

    if (type === 'pages-mirror') {
      const result = await dumpPages(token, env);
      return json({ success: true, type: 'pages-mirror', count: result.count });
    }

    return json({ error: 'type 必须是 backlinks / drafts-mirror / pages-mirror' }, 400);
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}