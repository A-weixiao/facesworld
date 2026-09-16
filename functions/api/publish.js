// ==============================================================
// functions/api/publish.js
// POST /api/publish   body: { path: "drafts/xxx.html" }
// 把草稿上线为正式页面：
//   1) drafts/xxx.html → /xxx.html
//   2) drafts.json 移除记录
//   3) pages.json 追加记录（保持一行一条）
// 只允许草稿作者本人发布
// ==============================================================

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';
import {
  getInstallationToken, getFileRaw, getFileMeta, putFile, deleteFile
} from '../_lib/github.js';

const DRAFTS_FILE = 'drafts.json';
const PAGES_FILE  = 'pages.json';

function formatDate(d) {
  const pad = function(n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
         ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

// ---------- 主入口 ----------
export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const draftPath = (body.path || '').trim();
  if (!draftPath || !/^drafts\/[a-z0-9-]+\.html$/.test(draftPath)) {
    return json({ error: '草稿路径不合法' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    // 1) 读 drafts.json，找到记录
    const draftsRaw = await getFileRaw(token, DRAFTS_FILE);
    if (!draftsRaw) return json({ error: 'drafts.json 不存在' }, 500);

    let drafts;
    try { drafts = JSON.parse(draftsRaw); }
    catch (e) { return json({ error: 'drafts.json 格式错误' }, 500); }
    if (!Array.isArray(drafts)) return json({ error: 'drafts.json 格式错误' }, 500);

    const idx = drafts.findIndex(function(d) { return d.path === draftPath; });
    if (idx === -1) return json({ error: '找不到该草稿' }, 404);

    const record = drafts[idx];

    // 2) 权限校验：只能发布自己的
    if (record.authorId == null) {
      return json({ error: '此草稿缺少 authorId，无法发布' }, 400);
    }
    if (record.authorId !== user.id) {
      return json({ error: '只能发布自己的草稿' }, 403);
    }

    // 3) 目标路径：/xxx.html
    const fileName   = draftPath.replace(/^drafts\//, '');
    const targetPath = fileName;

    // 4) 检查根目录是否已有同名文件
    const targetExists = await getFileMeta(token, targetPath);
    if (targetExists) {
      return json({ error: '根目录已存在同名文件 ' + targetPath + '，请修改草稿文件名后重试' }, 409);
    }

    // 5) 读草稿内容
    const draftContent = await getFileRaw(token, draftPath);
    if (!draftContent) return json({ error: '草稿文件不存在' }, 404);

    // 6) 写正式文件到根目录
    await putFile(
      token,
      targetPath,
      draftContent,
      'Publish: ' + targetPath + ' (by ' + user.username + ')'
    );

    // 7) 删草稿文件
    const draftMeta = await getFileMeta(token, draftPath);
    if (draftMeta) {
      await deleteFile(token, draftPath, 'Remove draft: ' + draftPath, draftMeta.sha);
    }

    // 8) 更新 pages.json（保持一行一条）
    const pagesRaw = await getFileRaw(token, PAGES_FILE);
    let pages = [];
    if (pagesRaw) {
      try {
        const parsed = JSON.parse(pagesRaw);
        if (Array.isArray(parsed)) pages = parsed;
      } catch (e) { pages = []; }
    }
    const pagesMeta = await getFileMeta(token, PAGES_FILE);

    const newEntry = {
      path: '/' + targetPath,
      title: record.title,
      tags: record.tags || [],
      author: record.author,
      authorId: record.authorId,
      date: record.date || formatDate(new Date())
    };
    pages.push(newEntry);

    await putFile(
      token,
      PAGES_FILE,
      formatJsonArray(pages),
      'Add page: ' + targetPath,
      pagesMeta ? pagesMeta.sha : null
    );

    // 9) 更新 drafts.json（移除该记录）
    drafts.splice(idx, 1);
    const draftsMeta = await getFileMeta(token, DRAFTS_FILE);
    await putFile(
      token,
      DRAFTS_FILE,
      formatJsonArray(drafts),
      'Remove draft entry: ' + draftPath,
      draftsMeta ? draftsMeta.sha : null
    );

    return json({ success: true, path: '/' + targetPath });

  } catch (err) {
    return json({ error: err.message || String(err) }, 500);
  }
}