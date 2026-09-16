// ==============================================================
// functions/api/delete-page.js
// POST /api/delete-page   body: { path: "/xxx.html" }
//
// 行为：不是真删，而是"移到旧页面区"
//   start.html         → old-start.html
//   trimmed-start.html → old-start.html
// pages.json 里对应记录的 path 同步更新
//
// 只有页面原作者可以调用
// ==============================================================

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, getFileMeta, putFile, deleteFile
} from '../_lib/github.js';

const PAGES_FILE = 'pages.json';

// ---------- 计算"旧页面"目标路径 ----------
// start.html         → old-start.html
// trimmed-start.html → old-start.html
// old-start.html     → 返回 null（已在旧页面区）
function computeOldPath(srcPath) {
  // ★ 拒绝 drafts/ 目录下的文件
  if (srcPath.indexOf('drafts/') === 0) {
    return null;
  }

  var slashIdx = srcPath.lastIndexOf('/');
  var dir  = slashIdx >= 0 ? srcPath.slice(0, slashIdx + 1) : '';
  var name = slashIdx >= 0 ? srcPath.slice(slashIdx + 1) : srcPath;

  var m = name.match(/^(.+)\.(html?)$/i);
  if (!m) return null;
  var baseName = m[1];
  var ext = '.' + m[2];

  if (/^old-/.test(baseName)) {
    return null; // 已经在旧页面区
  }
  if (/^trimmed-/.test(baseName)) {
    baseName = 'old-' + baseName.slice('trimmed-'.length);
  } else {
    baseName = 'old-' + baseName;
  }
  return dir + baseName + ext;
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const pagePath = (body.path || '').trim().replace(/^\//, '');
  if (!pagePath || !/^[a-zA-Z0-9_\-%:\.]+\.html?$/.test(pagePath)) {
    return json({ error: '路径不合法' }, 400);
  }

  // 计算目标路径
  const targetPath = computeOldPath(pagePath);
  if (!targetPath) {
    if (pagePath.indexOf('drafts/') === 0) {
      return json({ error: '草稿目录下的文件不能归档' }, 400);
    }
    return json({ error: '该页面已在旧页面区，或路径格式不支持' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    // 1) 读 pages.json
    const pagesRaw = await getFileRaw(token, PAGES_FILE);
    if (!pagesRaw) return json({ error: 'pages.json 不存在' }, 500);
    let pages;
    try { pages = JSON.parse(pagesRaw); }
    catch (e) { return json({ error: 'pages.json 格式错误' }, 500); }
    if (!Array.isArray(pages)) return json({ error: 'pages.json 格式错误' }, 500);

    // 2) 找记录
    var idx = -1;
    for (var i = 0; i < pages.length; i++) {
      if (String(pages[i].path || '').replace(/^\//, '') === pagePath) {
        idx = i; break;
      }
    }
    if (idx === -1) return json({ error: '找不到该页面记录' }, 404);

    var record = pages[idx];

    // 3) 权限校验：只允许原作者
    var isOwner =
      (record.authorId != null && record.authorId === user.id) ||
      (record.author === user.username);
    if (!isOwner) return json({ error: '只有原作者可以移动此页面' }, 403);

    // 4) 检查目标文件是否已存在
    const targetMeta = await getFileMeta(token, targetPath);
    if (targetMeta) {
      return json({ error: '目标文件 ' + targetPath + ' 已存在，无法覆盖' }, 409);
    }

    // 5) 读源文件
    const srcMeta = await getFileMeta(token, pagePath);
    if (!srcMeta) return json({ error: '源文件不存在' }, 404);
    const srcContent = await getFileRaw(token, pagePath);

    // 6) 写入目标文件
    await putFile(
      token,
      targetPath,
      srcContent,
      'Archive: ' + pagePath + ' → ' + targetPath + ' (by ' + user.username + ')'
    );

    // 7) 删除源文件
    await deleteFile(
      token,
      pagePath,
      'Archive: remove source ' + pagePath,
      srcMeta.sha
    );

    // 8) 更新 pages.json 里这条记录的 path 和 tags
    record.path = '/' + targetPath;

    // ★ 自动添加"旧页面"标签
    if (!Array.isArray(record.tags)) record.tags = [];
    if (record.tags.indexOf('旧页面') === -1) {
      record.tags.push('旧页面');
    }

    const pagesMeta = await getFileMeta(token, PAGES_FILE);
    await putFile(
      token,
      PAGES_FILE,
      formatJsonArray(pages),
      'Archive entry: ' + pagePath + ' → ' + targetPath,
      pagesMeta ? pagesMeta.sha : null
    );

    return json({
      success: true,
      from: pagePath,
      to: targetPath
    });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}