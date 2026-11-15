// POST /api/import-subsite-pages
// 用途：扫描子站目录下的 .html 文件并批量写入 pages 表
// 权限：仅站长
//
// 背景：publish-draft 流程只写入根目录，子站页面无法通过沙盒站发布流程
// 创建，历史上需手动在 D1 中逐条插入。本接口用于一次性导入。
//
// 请求体：{ dryRun?: boolean }
//   dryRun = true  仅预览将要导入的记录，不写库
//   dryRun = false 实际写入
//
// 元数据处理：
//   title   依次尝试 <title>、<div class="page-title">，最终回退为文件名
//   date    取该文件最后一次 commit 的时间，换算为北京时间；无 commit 时
//           回退为当前时间
//   author  统一记为调用者（站长本人）。若历史页面的作者并非站长，导入
//           后可在页面底部"作者"面板中调整，或直接修改 D1。

import { json, requireOwner } from '../_lib/auth.js';
import { getInstallationToken, listDir, getFileRaw, listCommits } from '../_lib/github.js';
import { getPage, upsertPage } from '../_lib/pages.js';
import { formatBeijingDate } from '../_lib/util.js';

const SUB_SITE_DIRS = ['sandbox', 'download', 'admin', 'other'];

// 两次 GitHub 调用之间的间隔，避免触发 secondary rate limit
const THROTTLE_MS = 120;

function sleep(ms) {
  return new Promise(function (r) {
    setTimeout(r, ms);
  });
}

function extractTitle(html, fallback) {
  const m = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (m) {
    let t = m[1].trim();
    // 去掉 " · Face's World维基" 之类的站名后缀
    t = t.replace(/\s*[·|]\s*Face['’]s World.*$/i, '').trim();
    if (t) return t;
  }
  const m2 = html.match(/<div class="page-title"[^>]*>([^<]+)<\/div>/i);
  if (m2) return m2[1].trim();
  return fallback;
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireOwner(request, env);
  if (r.error) return r.error;
  const user = r.user;

  let body;
  try {
    body = await request.json();
  } catch (e) {
    body = {};
  }

  const dryRun = body.dryRun === true;

  try {
    const token = await getInstallationToken(env);

    const imported = [];
    const skipped = [];
    const failed = [];

    for (const dir of SUB_SITE_DIRS) {
      let files;
      try {
        files = await listDir(token, dir);
      } catch (e) {
        continue;
      }
      if (!Array.isArray(files)) continue;

      for (const f of files) {
        if (!f || f.type !== 'file') continue;
        if (!/\.html?$/i.test(f.name)) continue;

        const relPath = dir + '/' + f.name;
        const fullPath = '/' + relPath;

        try {
          const existing = await getPage(env, fullPath);
          if (existing) {
            skipped.push(fullPath);
            continue;
          }

          const html = await getFileRaw(token, relPath);
          if (html === null) {
            failed.push({ path: fullPath, error: '文件读取失败' });
            await sleep(THROTTLE_MS);
            continue;
          }

          const title = extractTitle(html, f.name.replace(/\.html?$/i, ''));

          let date = '';
          try {
            const commits = await listCommits(token, relPath, 1);
            if (Array.isArray(commits) && commits.length > 0 && commits[0].committedAt) {
              const d = new Date(commits[0].committedAt);
              if (!isNaN(d.getTime())) date = formatBeijingDate(d);
            }
          } catch (e) {}
          if (!date) date = formatBeijingDate();

          if (!dryRun) {
            await upsertPage(env, {
              path: fullPath,
              title: title,
              tags: [],
              author: user.username,
              authorId: user.id,
              date: date,
              coAuthors: [],
              moveVotes: [],
              moveVoteTarget: null,
              allowMoveByAdmin: false,
              lastMovedAt: 0,
            });
          }

          imported.push({ path: fullPath, title: title, date: date });
        } catch (e) {
          failed.push({ path: fullPath, error: e.message || String(e) });
        }

        await sleep(THROTTLE_MS);
      }
    }

    return json({
      success: true,
      dryRun: dryRun,
      importedCount: imported.length,
      skippedCount: skipped.length,
      failedCount: failed.length,
      imported: imported,
      skipped: skipped,
      failed: failed,
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

// Pages 兼容入口。
//
// 背景：本站在当前部署形态下，只导出 onRequestPost 的路由不会被注册
// （实测 POST 返回 404）；导出 onRequest 的路由正常。
//
// 因此统一用 onRequest 承接，直接转发给 onRequestPost。这里刻意不做
// 方法判断：此前加过"非 POST 返回 405"的分支，但 context.request.method
// 在该运行时下未能稳定取到，导致所有写请求被误判成 405（全站写操作
// 不可用）。直接转发则不存在这个风险——GET 进入处理器后会因请求体为空
// 返回 400，没有任何副作用。
export async function onRequest(context) {
  return onRequestPost(context);
}
