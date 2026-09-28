// POST /api/rebuild  { type: 'backlinks' | 'drafts-mirror' | 'pages-mirror' }
// 站长专用。手动触发重建。
// 原 rebuild-backlinks.js / rebuild-drafts-mirror.js / rebuild-pages-mirror.js 已合并到此
//
//   backlinks      全量扫描页面 HTML 重算反链
//   drafts-mirror  把 D1 drafts 表 dump 回 drafts.json
//   pages-mirror   把 D1 pages 表 dump 回 pages.json

import { json, requireOwner, readJsonBody } from '../_lib/auth.js';
import { getInstallationToken } from '../_lib/github.js';
import { rebuildBacklinks } from '../_lib/backlinks.js';
import { dumpToGitHub as dumpDrafts } from '../_lib/drafts.js';
import { dumpToGitHub as dumpPages } from '../_lib/pages.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireOwner(request, env);
  if (r.error) return r.error;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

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