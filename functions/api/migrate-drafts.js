// ==============================================================
// functions/api/migrate-drafts.js
// POST /api/migrate-drafts
// 一次性把 drafts.json 导入 D1
// 站长专用
//
//  先清空 drafts 表，再全量导入 —— 无论跑过几次，结果都是"和当前 drafts.json 一致"
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken, getFileRaw } from '../_lib/github.js';
import {
  upsertDraft, clearAllDrafts, listDrafts
} from '../_lib/drafts.js';

const DRAFTS_FILE = 'drafts.json';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);
  if (!user.is_owner) return json({ error: '只有站长可以执行迁移' }, 403);

  try {
    const token = await getInstallationToken(env);
    const raw = await getFileRaw(token, DRAFTS_FILE);
    if (!raw) return json({ error: 'drafts.json 不存在' }, 500);

    let drafts;
    try { drafts = JSON.parse(raw); }
    catch (e) { return json({ error: 'drafts.json 格式错误' }, 500); }
    if (!Array.isArray(drafts)) {
      return json({ error: 'drafts.json 不是数组' }, 500);
    }

    await clearAllDrafts(env);

    var imported = 0;
    var skipped = 0;

    for (var i = 0; i < drafts.length; i++) {
      var d = drafts[i];
      if (!d || !d.path || typeof d.path !== 'string') {
        skipped++;
        continue;
      }
      try {
        await upsertDraft(env, d);
        imported++;
      } catch (e) {
        console.error('[migrate-drafts] upsert 失败:', d.path, e.message);
        skipped++;
      }
    }

    // 校验
    const verify = await listDrafts(env);

    return json({
      success: true,
      sourceCount: drafts.length,
      imported: imported,
      skipped: skipped,
      d1Count: verify.length
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}