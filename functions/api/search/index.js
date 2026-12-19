// GET /api/search          （原接口，保留）
// GET /api/search?q=xxx    （兼容旧调用）
// GET /api/search?mode=fts （FTS5 全文搜索）
// GET /api/search?prefix=sandbox （按站点过滤，prefix 为空/缺省则不过滤）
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
//
// ── 为什么 prefix 必须在 SQL 里过滤 ───────────────────────────
//
// 统一搜索页按站点分选项（主站 / 沙盒站 / …），页面按路径前缀归属：
//   /admin/* 归职员站，/sandbox/* 归沙盒站，/download/* 归资源站，
//   其余归主站。
//
// 三条 SQL 都是 LIMIT 50 在数据库侧截断。如果先取 50 条再在前端按
// 前缀过滤，主站命中 50 条时会把配额占满，沙盒站的 4 条永远拿不到 ——
// 用户看到「沙盒站页面：无结果」而实际有。所以过滤必须下推到 SQL。

import { json } from '../../_lib/auth.js';
import { cachedJson } from '../../_lib/cache.js';
import { SUB_SITES } from '../../_lib/sites.js';

// 前缀对应的 LIKE 模式。空串 / main 表示主站，要排除所有子站目录。
// 其它值按 `/前缀/%` 过滤。
//
// 站点清单从 _lib/sites.js 读，不在这里另写一份 —— 新增站点时只改
// 那一处，这里自动跟上。
const SITE_PREFIXES = Object.keys(SUB_SITES);
const MAIN_EXCLUDES = ['sandbox', 'admin', 'drafts', 'download', 'other'];

function likeEscape(s) {
  return String(s).replace(/[%_\\]/g, '\\$&');
}

/** 把 prefix 参数解析成「额外 SQL 条件 + 绑定值」。返回 null 表示不过滤。 */
function prefixFilter(prefix) {
  if (!prefix) return null;

  const p = String(prefix).trim().toLowerCase();
  if (!p) return null;

  if (p === 'main') {
    // 主站页面 = 根路径页面，排除所有子站目录
    const cond = MAIN_EXCLUDES.map((d) => "p.path NOT LIKE '/" + d + "/%'").join(' AND ');
    return { cond: cond, bind: [] };
  }

  if (SITE_PREFIXES.indexOf(p) === -1) return null; // 不认识的站：当作不过滤

  return {
    cond: "p.path LIKE ? ESCAPE '\\'",
    bind: ['/' + likeEscape(p) + '/%'],
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim();
  const qLower = q.toLowerCase();
  const prefix = url.searchParams.get('prefix') || '';

  if (!q) return json({ results: [], mode: 'empty' });

  // 缓存键带上查询词与前缀；不同查询词、不同站点互不影响
  const cacheKey =
    '/api/search?q=' + encodeURIComponent(qLower) +
    (prefix ? '&prefix=' + encodeURIComponent(prefix) : '');

  return cachedJson(context, cacheKey, 60, async () => {
    // 三级降级的每一级都必须检查**结果是否为空**，不能只判断真假。
    //
    // searchFts / searchBodyText 返回的是 `results || []` —— 空数组在 JS
    // 里是 truthy。原先写的是 `if (fts) return ...`，于是只要 pages_fts
    // 表存在（正常部署就有），任何 0 命中的搜索词都会在第一级直接返回
    // 空结果，第二级 body_text 与第三级 title/tags 兜底永远不执行。
    //
    // 表现：全站搜索"经常搜不到"，而实际上标题是能匹配上的。

    const filter = prefixFilter(prefix);

    // ---------- 1. 尝试 FTS5 ----------
    const fts = await searchFts(env, q, filter).catch(() => null);
    if (fts && fts.length) return { results: fts, mode: 'fts' };

    // ---------- 2. 尝试 body_text 列 ----------
    const body = await searchBodyText(env, qLower, filter).catch(() => null);
    if (body && body.length) return { results: body, mode: 'body' };

    // ---------- 3. 回退到标题 / 标签 ----------
    const where = ['LOWER(title) LIKE ?', 'LOWER(tags) LIKE ?'];
    const bind = ['%' + qLower + '%', '%' + qLower + '%'];
    if (filter) {
      where.push(filter.cond);
      bind.push(...filter.bind);
    }
    const { results } = await env.DB.prepare(
      'SELECT p.path, p.title, p.tags FROM pages p ' +
        'WHERE ' + where.join(' AND ') +
        ' ORDER BY p.date DESC LIMIT 50',
    )
      .bind(...bind)
      .all();

    return { results: results || [], mode: 'title' };
  });
}

// FTS5 查询。表不存在时抛错，由调用方降级。
async function searchFts(env, q, filter) {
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

  let where = 'pages_fts MATCH ?';
  const bind = [expr];
  if (filter) {
    where += ' AND ' + filter.cond;
    bind.push(...filter.bind);
  }

  const { results } = await env.DB.prepare(
    'SELECT p.path, p.title, p.tags FROM pages_fts f ' +
      'JOIN pages p ON p.path = f.path ' +
      'WHERE ' + where + ' ORDER BY rank LIMIT 50',
  )
    .bind(...bind)
    .all();

  return results || [];
}

// body_text 列查询（较慢但兼容性最好）。
async function searchBodyText(env, qLower, filter) {
  const where = ['LOWER(body_text) LIKE ?', 'LOWER(title) LIKE ?', 'LOWER(tags) LIKE ?'];
  const bind = ['%' + qLower + '%', '%' + qLower + '%', '%' + qLower + '%'];
  if (filter) {
    where.push(filter.cond);
    bind.push(...filter.bind);
  }

  const { results } = await env.DB.prepare(
    'SELECT p.path, p.title, p.tags FROM pages p ' +
      'WHERE ' + where.join(' AND ') +
      ' ORDER BY p.date DESC LIMIT 50',
  )
    .bind(...bind)
    .all();

  return results || [];
}
