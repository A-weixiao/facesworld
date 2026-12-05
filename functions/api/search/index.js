// GET /api/search          （原接口，保留）
// GET /api/search?q=xxx    （兼容旧调用）
// GET /api/search?mode=fts （FTS5 全文搜索）
//
// 搜索范围：
//   旧实现只匹配 title 与 tags，正文完全搜不到。维基的核心诉求是
//   "按内容找到页面"，因此改为三级策略：
//
//     1. FTS5 虚拟表（pages_fts）—— 最优，支持中文 trigram 分词
//     2. 纯文本列（pages.body_text）—— 回退，LIKE 匹配
//     3. 原来的 title/tags 匹配 —— 最终兜底
//
// 为什么要回退：正文文件存在 GitHub，不在 D1 里。搜索索引必须单独
// 维护（保存页面时写入）。若索引表还没建、或尚未回填历史数据，
// 搜索不能直接报错，必须退回到旧行为。

import { json } from '../../_lib/auth.js';
import { cachedJson } from '../../_lib/cache.js';
import { htmlToSearchText } from '../../_lib/util.js';

// 把 HTML 转成可搜索的纯文本：去标签、去脚本样式、压缩空白。
//
// 保留中文与字母数字，其余标点统一成空格——目的是让 "书架会自行重组"
// 这样的短语能被拆成可匹配的词元。

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim();
  const qLower = q.toLowerCase();

  if (!q) return json({ results: [], mode: 'empty' });

  // 缓存键带上查询词；不同查询词互不影响
  const cacheKey = '/api/search?q=' + encodeURIComponent(qLower);

  return cachedJson(context, cacheKey, 60, async () => {
    // 三级降级的每一级都必须检查**结果是否为空**，不能只判断真假。
    //
    // searchFts / searchBodyText 返回的是 `results || []` —— 空数组在 JS
    // 里是 truthy。原先写的是 `if (fts) return ...`，于是只要 pages_fts
    // 表存在（正常部署就有），任何 0 命中的搜索词都会在第一级直接返回
    // 空结果，第二级 body_text 与第三级 title/tags 兜底永远不执行。
    //
    // 表现：全站搜索"经常搜不到"，而实际上标题是能匹配上的。

    // ---------- 1. 尝试 FTS5 ----------
    const fts = await searchFts(env, q).catch(() => null);
    if (fts && fts.length) return { results: fts, mode: 'fts' };

    // ---------- 2. 尝试 body_text 列 ----------
    const body = await searchBodyText(env, qLower).catch(() => null);
    if (body && body.length) return { results: body, mode: 'body' };

    // ---------- 3. 回退到标题 / 标签 ----------
    const { results } = await env.DB.prepare(
      'SELECT path, title, tags FROM pages ' +
        'WHERE LOWER(title) LIKE ? OR LOWER(tags) LIKE ? ' +
        'ORDER BY date DESC LIMIT 50',
    )
      .bind('%' + qLower + '%', '%' + qLower + '%')
      .all();

    return { results: results || [], mode: 'title' };
  });
}

// FTS5 查询。表不存在时抛错，由调用方降级。
async function searchFts(env, q) {
  // trigram 分词下可直接用 LIKE 风格；普通分词需要 MATCH 语法。
  // 这里用 MATCH 并把用户输入按空格切成多个词，全部命中才算匹配。
  const terms = q.split(/\s+/).filter(Boolean);
  if (terms.length === 0) return null;

  // 转义双引号，避免破坏 FTS5 语法
  const expr = terms
    .map(function (t) {
      return '"' + t.replace(/"/g, '""') + '"';
    })
    .join(' AND ');

  const { results } = await env.DB.prepare(
    'SELECT p.path, p.title, p.tags FROM pages_fts f ' +
      'JOIN pages p ON p.path = f.path ' +
      'WHERE pages_fts MATCH ? ORDER BY rank LIMIT 50',
  )
    .bind(expr)
    .all();

  return results || [];
}

// body_text 列查询（较慢但兼容性最好）。
async function searchBodyText(env, qLower) {
  const { results } = await env.DB.prepare(
    'SELECT path, title, tags FROM pages ' +
      'WHERE LOWER(body_text) LIKE ? OR LOWER(title) LIKE ? OR LOWER(tags) LIKE ? ' +
      'ORDER BY date DESC LIMIT 50',
  )
    .bind('%' + qLower + '%', '%' + qLower + '%', '%' + qLower + '%')
    .all();

  return results || [];
}
