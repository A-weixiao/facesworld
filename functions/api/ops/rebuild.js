// POST /api/ops/rebuild  { type: 'backlinks' | 'drafts-mirror' | 'pages-mirror' }
// 权限：仅站长
// 用途：手动触发数据重建
//
//   backlinks       全量扫描页面 HTML 重算反链
//   drafts-mirror   将 D1 drafts 表导出至 drafts.json
//   pages-mirror    将 D1 pages 表导出至 pages.json

import { requireOwner } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { getInstallationToken } from '../../_lib/github.js';
import { rebuildBacklinks } from '../../_lib/backlinks.js';
import { dumpToGitHub as dumpDrafts } from '../../_lib/drafts.js';
import { dumpToGitHub as dumpPages } from '../../_lib/pages.js';

export async function onRequest(context) {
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
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
