// 迭代页（-part 系列）的标签共享。
//
// 需求：xxx-part1 / xxx-part2 … 与主页面 xxx 共用同一套标签。
//   改任意一页的标签，整组都要跟着变；否则列表页按标签筛出来的结果会
//   残缺（比如只有 part1 带"故事"标签，part2 就不出现）。
//
// 做法：写入标签时，把整组（主页面 + 所有 -part 页）的 tags 一起更新。
// 读取时不需要特殊处理——每页本来就有自己的 tags 字段，组内保持一致即可。
//
// 为什么写入而不是读取时虚拟化：
//   列表页、搜索、按标签筛选都直接查 pages.tags（`WHERE tags LIKE '%"x"%'`）。
//   如果只存一份、读时再拼，就要改所有查询点。写入时保持一致，这些查询
//   一行都不用动。

import { iterationBase } from './util.js';

/**
 * 找出与给定路径同属一个迭代组的所有页面路径。
 *
 * @param {object} env
 * @param {string} pagePath  任意组内路径，带不带前导 / 均可
 * @returns {Promise<string[]>} 组内全部路径（带前导 /），含主页面
 */
export async function findIterationGroup(env, pagePath) {
  const clean = String(pagePath || '')
    .trim()
    .replace(/^\/+/, '');
  if (!clean) return [];

  // 组的主页面：迭代页去掉 -partN，普通页保持原样
  const base = iterationBase(clean);
  const rootPath = base ? base + '.html' : clean;
  // LIKE 前缀用文件名主干（不含扩展名）
  const stem = rootPath.replace(/\.html?$/i, '');

  try {
    const { results } = await env.DB.prepare('SELECT path FROM pages WHERE path = ? OR path LIKE ?')
      .bind('/' + rootPath, '/' + stem + '-part%')
      .all();

    const paths = (results || []).map(function (r) {
      return r.path;
    });

    // 保证主页面在列表里（它可能尚未发布，只有草稿）
    if (paths.indexOf('/' + rootPath) === -1) {
      paths.push('/' + rootPath);
    }
    return paths;
  } catch (e) {
    console.warn('[tag-share] 查询迭代组失败:', pagePath, e && e.message);
    return ['/' + rootPath];
  }
}

/**
 * 把整组的标签设为同一份。
 *
 * 同时更新 pages 与 drafts 两张表——页面在发布前是草稿，发布后是页面，
 * 只更新其中一张会导致「草稿里改了标签、发布后没生效」。两表都写，
 * 谁存在就更新谁。
 *
 * @param {object} env
 * @param {string} anyPath   组内任意路径（可带 drafts/ 前缀）
 * @param {string[]} tags    新的标签数组
 * @returns {Promise<{updated: string[], tags: string[]}>}
 */
export async function syncGroupTags(env, anyPath, tags) {
  const clean = String(anyPath || '')
    .trim()
    .replace(/^\/+/, '');
  const isDraft = clean.indexOf('drafts/') === 0;

  // 草稿与正式页面是不同的命名空间，各自处理各自的组
  const group = isDraft ? await findDraftGroup(env, clean) : await findIterationGroup(env, clean);

  const json = JSON.stringify(Array.isArray(tags) ? tags : []);
  const table = isDraft ? 'drafts' : 'pages';

  const updated = [];
  for (const p of group) {
    try {
      const r = await env.DB.prepare('UPDATE ' + table + ' SET tags = ? WHERE path = ?')
        .bind(json, p)
        .run();
      if (r.meta && r.meta.changes > 0) updated.push(p);
    } catch (e) {
      console.warn('[tag-share] 更新失败:', p, e && e.message);
    }
  }

  return { updated: updated, tags: Array.isArray(tags) ? tags : [] };
}

/** 草稿版的组查询：drafts 表的 path 不带前导斜杠。 */
async function findDraftGroup(env, draftPath) {
  const base = iterationBase(draftPath);
  const rootPath = base ? base + '.html' : draftPath;
  const stem = rootPath.replace(/\.html?$/i, '');

  try {
    const { results } = await env.DB.prepare(
      'SELECT path FROM drafts WHERE path = ? OR path LIKE ?',
    )
      .bind(rootPath, stem + '-part%')
      .all();

    const paths = (results || []).map(function (r) {
      return r.path;
    });
    if (paths.indexOf(rootPath) === -1) paths.push(rootPath);
    return paths;
  } catch (e) {
    console.warn('[tag-share] 查询草稿组失败:', draftPath, e && e.message);
    return [rootPath];
  }
}
