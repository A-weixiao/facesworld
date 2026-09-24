// ==============================================================
// functions/api/migrate-pages.js
// POST /api/migrate-pages
// 一次性把 pages.json 导入 D1
// 站长专用
//
//  设计：先清空 pages 表，再全量导入。
//  这样无论之前跑过几次，结果都是"和当前 pages.json 一致"。
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken, getFileRaw } from '../_lib/github.js';
import { upsertPage, clearAllPages, listPages } from '../_lib/pages.js';

const PAGES_FILE = 'pages.json';

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);
  if (!user.is_owner) return json({ error: '只有站长可以执行迁移' }, 403);

  try {
    const token = await getInstallationToken(env);
    const raw = await getFileRaw(token, PAGES_FILE);
    if (!raw) return json({ error: 'pages.json 不存在' }, 500);

    let pages;
    try { pages = JSON.parse(raw); }
    catch (e) { return json({ error: 'pages.json 格式错误' }, 500); }
    if (!Array.isArray(pages)) {
      return json({ error: 'pages.json 不是数组' }, 500);
    }

    // 清空后全量导入
    await clearAllPages(env);

    var imported = 0;
    var skipped = 0;

    for (var i = 0; i < pages.length; i++) {
      var p = pages[i];
      if (!p || !p.path || typeof p.path !== 'string') {
        skipped++;
        continue;
      }
      try {
        await upsertPage(env, p);
        imported++;
      } catch (e) {
        console.error('[migrate-pages] upsert 失败:', p.path, e.message);
        skipped++;
      }
    }

    // 校验：D1 里的行数
    const verify = await listPages(env);

    return json({
      success: true,
      sourceCount: pages.length,
      imported: imported,
      skipped: skipped,
      d1Count: verify.length
    });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}