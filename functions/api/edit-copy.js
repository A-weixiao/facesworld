// POST /api/edit-copy  { path: "/xxx" }
// 权限：页面作者本人 / 站长
// 用途：在 drafts/ 下创建页面副本并写入 drafts 表，副本会出现在沙盒站，
//       用于向原作者提交修改建议
//
// 说明：编辑副本只从根目录页面创建。子站页面（sandbox/、download/ 等）
// 不在此接口的适用范围。沙盒站页面本身即位于沙盒站，无需创建副本。

import { json, requireLogin, readJsonBody } from '../_lib/auth.js';
import { getInstallationToken, getFileRaw, putFile } from '../_lib/github.js';
import { getPage } from '../_lib/pages.js';
import { upsertDraft, scheduleDraftsMirror } from '../_lib/drafts.js';
import { formatBeijingDate, isValidRootPagePath, isSandboxPath } from '../_lib/util.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const srcPath = (body.path || '').trim().replace(/^\//, '');

  // 沙盒页面本身即位于沙盒站，无需创建编辑副本。
  // 先于通用路径校验判断，以便给出更明确的错误信息。
  if (isSandboxPath(srcPath)) {
    return json({ error: '沙盒站页面无需创建编辑副本，直接编辑即可' }, 400);
  }

  // 仅允许根目录页面。子站页面不支持通过本接口创建编辑副本。
  if (!isValidRootPagePath(srcPath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const record = await getPage(env, srcPath);
    if (!record) return json({ error: '该页面不在索引中' }, 404);

    if (record.authorId == null) {
      return json({ error: '此页面缺少 authorId，无法验证作者身份' }, 400);
    }

    const isAuthor = record.authorId === user.id;
    const isOwner = user.is_owner === true;

    if (!isAuthor && !isOwner) {
      return json({ error: '只有页面作者本人或站长可以编辑' }, 403);
    }

    const token = await getInstallationToken(env);

    const srcContent = await getFileRaw(token, srcPath);
    if (srcContent === null) return json({ error: '源文件不存在' }, 404);

    const uniq = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    const baseName = srcPath.replace(/\.(md|html?)$/i, '');
    // 保留源文件扩展名，默认 .html（根目录页面只允许 .html/.htm）
    const srcExt = (/\.(md|html?)$/i.exec(srcPath) || [])[1];
    const ext = '.' + (srcExt || 'html').toLowerCase().replace('htm', 'html');
    const draftName = baseName + '_edit_' + uniq + ext;
    const draftPath = 'drafts/' + draftName;

    await putFile(
      token,
      draftPath,
      srcContent,
      'Edit copy of ' + srcPath + ' (by ' + user.username + ')',
    );

    let theme = '';
    const themeMatch = srcContent.match(/<html[^>]*\sdata-theme="([^"]+)"/);
    if (themeMatch) {
      const t = themeMatch[1];
      if (t !== 'dark' && t !== 'light') theme = t;
    }

    const entry = {
      id: 'draft-' + draftName.replace(/\.html?$/i, ''),
      path: draftPath,
      title: (record.title || baseName) + '（编辑副本）',
      tags: Array.isArray(record.tags) ? record.tags.slice() : [],
      date: formatBeijingDate(),
      status: 'revision',
      author: user.username,
      authorId: user.id,
      theme: theme,
    };

    await upsertDraft(env, entry);
    scheduleDraftsMirror(token, env, context);

    return json({
      success: true,
      draftPath: draftPath,
      entry: entry,
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

// Pages 部署兼容：只导出 onRequestPost 的路由在本站的构建形态下不会被
// 注册（实测 POST 返回 404），而导出 onRequest 的路由正常。此处补一个
// 方法感知的分发入口，避免把 GET 也错误地送进 POST 处理器。
export async function onRequest(context) {
  const method = context.request.method;
  if (method !== 'POST') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'POST', 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  return onRequestPost(context);
}
