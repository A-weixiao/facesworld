// ==============================================================
// functions/api/rebuild-drafts-mirror.js
// POST /api/rebuild-drafts-mirror
// 站长专用：手动把 D1 drafts 表内容 dump 回 drafts.json
//
//  用途：
//    · 迁移后立即同步一次
//    · D1 和 drafts.json 不一致时手动修复
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken } from '../_lib/github.js';
import { dumpToGitHub } from '../_lib/drafts.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);
  if (!user.is_owner) return json({ error: '只有站长可以执行' }, 403);

  try {
    const token = await getInstallationToken(env);
    const result = await dumpToGitHub(token, env);
    return json({ success: true, count: result.count });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}