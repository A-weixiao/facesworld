// POST /api/search/rebuild
// 权限：仅站长
// 用途：全量重建全文搜索索引。
//
// 什么时候需要跑：
//   1. 首次执行 schema-search.sql 之后（历史页面还没有索引）
//   2. 索引结构变更（比如分词方式改了）
//   3. 怀疑索引与正文不同步时
//
// 日常保存页面会自动增量更新索引（见 page-content.js），不需要手动跑。
//
// 实现说明：逐页从 GitHub 读取内容并写索引。站点规模在数十页时很快；
// 若将来上千页，应该改成 Cloudflare Queues 或分批调用。

import { requireOwner } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { getInstallationToken, getFileRaw } from '../../_lib/github.js';
import { rebuildAll } from '../../_lib/search-index.js';
import { safeErrorText } from '../../_lib/util.js';

export async function onRequest(context) {
  const { request, env } = context;

  const r = await requireOwner(request, env);
  if (r.error) return r.error;

  try {
    const token = await getInstallationToken(env);

    // readContent 由 rebuildAll 逐页调用。这里先取一次 token 复用，
    // 避免每页都去申请 installation token。
    const result = await rebuildAll(env, async function (path) {
      return await getFileRaw(token, path);
    });

    // 能力探测结果直接回报，便于判断用户是否漏执行了 schema
    const caps = result.caps || {};
    const hints = [];
    if (!caps.hasFts) hints.push('pages_fts 表不存在（FTS5 不可用或未建表）');
    if (!caps.hasBodyText) hints.push('pages.body_text 列不存在（未执行 ALTER TABLE）');
    if (hints.length) hints.push('搜索仍在用 title/tags 匹配，请执行 schema-search.sql');

    return json({
      success: true,
      total: result.total,
      indexed: result.indexed,
      skipped: result.skipped,
      capabilities: { fts: !!caps.hasFts, bodyText: !!caps.hasBodyText },
      hints: hints,
    });
  } catch (e) {
    // 与同域其它端点一致：上游/D1 原文只进日志，不回给客户端。
    // 这个端点只有站长能调，但站长恰恰最不该被 schema 明文淹没。
    console.error('[search-rebuild]', e && e.message);
    return json({ error: safeErrorText(e) }, 500);
  }
}
