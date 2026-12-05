// 搜索索引的写入 / 删除 / 回填。
//
// 正文存在 GitHub，搜索需要 D1 里的一份副本，所以每次页面内容变更都要
// 同步索引。三个可能的失败点必须容忍：
//   1. pages_fts 表不存在（用户没执行 schema-search.sql）
//   2. body_text 列不存在（同上）
//   3. ALTER 过但索引还没回填
//
// 所有函数都不抛异常——索引失败绝不能影响页面保存本身。搜索侧已经
// 有三级降级（FTS → body_text → title/tags），索引缺失只是降级，
// 不是故障。

import { htmlToSearchText } from './util.js';

// 索引正文的最大长度。超出部分截断——单页 20000 字已远超实际需要，
// 也能避免把大段 HTML 塞进 D1 的单个 TEXT 字段。
const MAX_BODY = 20000;

// 探测能力，结果按 DB 对象缓存（同一请求内只查一次）
const CAP_CACHE = new WeakMap();

async function detectCapabilities(env) {
  if (!env || !env.DB) return { hasFts: false, hasBodyText: false };
  if (CAP_CACHE.has(env.DB)) return CAP_CACHE.get(env.DB);

  // 探测本身每一步都有 try/catch，理论上不会 reject；但缓存的是 promise，
  // 一旦它 reject，WeakMap 会把同一个 rejected promise 还给这个 DB 对象的
  // 所有后续调用 —— 索引功能永久失效且无从发现。
  //
  // 所以：把失败折叠成"没有能力"的正常返回值，保证缓存里永远是 resolved。
  const promise = (async function () {
    let hasFts = false;
    let hasBodyText = false;

    try {
      await env.DB.prepare('SELECT 1 FROM pages_fts LIMIT 1').first();
      hasFts = true;
    } catch (e) {
      hasFts = false;
    }

    try {
      await env.DB.prepare('SELECT body_text FROM pages LIMIT 1').first();
      hasBodyText = true;
    } catch (e) {
      hasBodyText = false;
    }

    return { hasFts: hasFts, hasBodyText: hasBodyText };
  })().catch(function (e) {
    console.warn('[search-index] 能力探测失败，按无索引处理:', e && e.message);
    return { hasFts: false, hasBodyText: false };
  });

  CAP_CACHE.set(env.DB, promise);
  return promise;
}

/**
 * 写入或更新某页面的搜索索引。
 *
 * 路径约定很重要：pages 表的 path 带前导斜杠（'/regions.html'），
 * pages_fts 里也统一存带斜杠的形式——否则 search.js 里的
 * `JOIN pages p ON p.path = f.path` 永远匹配不上，表现为
 * "mode=fts 但永远 0 条结果"。
 *
 * @param {string} path       页面路径，带不带前导 / 都可以
 * @param {string} title      标题
 * @param {string} html       完整 HTML 原文
 */
export async function indexPage(env, path, title, html) {
  const cleanPath = normalizePath(path);
  if (!cleanPath) return;

  const caps = await detectCapabilities(env);
  if (!caps.hasFts && !caps.hasBodyText) return; // 索引结构未建，静默跳过

  const body = htmlToSearchText(html).slice(0, MAX_BODY);
  const safeTitle = String(title || '').slice(0, 500);

  // 先写 body_text（如果该列存在）
  if (caps.hasBodyText) {
    try {
      await env.DB.prepare('UPDATE pages SET body_text = ? WHERE path = ?')
        .bind(body, cleanPath)
        .run();
    } catch (e) {
      console.warn('[search-index] 写 body_text 失败:', cleanPath, e && e.message);
    }
  }

  // 再写 FTS
  if (caps.hasFts) {
    try {
      // FTS5 虚拟表不支持 UPSERT，先删后插
      await env.DB.prepare('DELETE FROM pages_fts WHERE path = ?').bind(cleanPath).run();
      await env.DB.prepare('INSERT INTO pages_fts (path, title, body) VALUES (?, ?, ?)')
        .bind(cleanPath, safeTitle, body)
        .run();
    } catch (e) {
      console.warn('[search-index] 写 pages_fts 失败:', cleanPath, e && e.message);
    }
  }
}

/** 路径统一为带前导斜杠的形式；空值返回空串。 */
function normalizePath(path) {
  const p = String(path || '').trim();
  if (!p) return '';
  return p.startsWith('/') ? p : '/' + p;
}

/** 删除某页面的索引（页面被删时调用）。 */
export async function removePageIndex(env, path) {
  const cleanPath = normalizePath(path);
  if (!cleanPath) return;

  const caps = await detectCapabilities(env);

  if (caps.hasFts) {
    try {
      await env.DB.prepare('DELETE FROM pages_fts WHERE path = ?').bind(cleanPath).run();
    } catch (e) {}
  }
  if (caps.hasBodyText) {
    try {
      await env.DB.prepare("UPDATE pages SET body_text = '' WHERE path = ?").bind(cleanPath).run();
    } catch (e) {}
  }
}

/**
 * 全量回填。供 /api/search-rebuild 调用。
 * @returns {{total:number, indexed:number, skipped:number, caps:object}}
 */
export async function rebuildAll(env, readContent) {
  const caps = await detectCapabilities(env);

  const { results } = await env.DB.prepare('SELECT path, title FROM pages').all();
  const pages = results || [];

  let indexed = 0;
  let skipped = 0;

  for (const p of pages) {
    const cleanPath = String(p.path || '').replace(/^\//, '');
    if (!cleanPath) {
      skipped++;
      continue;
    }
    try {
      const html = await readContent(cleanPath);
      if (!html) {
        skipped++;
        continue;
      }
      await indexPage(env, cleanPath, p.title || '', html);
      indexed++;
    } catch (e) {
      console.warn('[search-index] 回填失败:', cleanPath, e && e.message);
      skipped++;
    }
  }

  return { total: pages.length, indexed: indexed, skipped: skipped, caps: caps };
}
