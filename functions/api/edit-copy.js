// POST /api/edit-copy  { path: "/xxx" }
// 权限：页面作者本人 / 站长
// 用途：在 drafts/ 下创建页面副本并写入 drafts 表，副本会出现在沙盒站，
//       用于向原作者提交修改建议

import { json, requireLogin, readJsonBody } from '../_lib/auth.js';
import { getInstallationToken, getFileRaw, putFile } from '../_lib/github.js';
import { getPage } from '../_lib/pages.js';
import { upsertDraft, scheduleDraftsMirror } from '../_lib/drafts.js';
import { formatBeijingDate } from '../_lib/util.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const srcPath = (body.path || '').trim().replace(/^\//, '');
  if (!/^[a-zA-Z0-9_\-\.]+\.html?$/.test(srcPath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const record = await getPage(env, srcPath);
    if (!record) return json({ error: '该页面不在索引中' }, 404);

    // 沙盒页本身即位于沙盒站，无需创建编辑副本
    if (srcPath.indexOf('sandbox/') === 0) {
      return json({ error: '沙盒站页面无需创建编辑副本，直接编辑即可' }, 400);
    }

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

    // 以随机 ID 作为唯一键，双击按钮时两次请求不会撞车。
    // 旧数据使用毫秒时间戳，新数据使用 12 位十六进制。
    // 下游正则均兼容 [a-z0-9]+。
    const uniq = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    const baseName = srcPath.replace(/\.html?$/i, '');
    const draftName = baseName + '-edit-' + uniq + '.html';
    const draftPath = 'drafts/' + draftName;

    await putFile(
      token,
      draftPath,
      srcContent,
      'Edit copy of ' + srcPath + ' (by ' + user.username + ')'
    );

    // 从原页面 HTML 解析板式。dark / light 为默认板式的内部值，
    // 写入草稿时归一化为空串。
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
      theme: theme
    };

    await upsertDraft(env, entry);
    scheduleDraftsMirror(token, env, context);

    return json({
      success: true,
      draftPath: draftPath,
      entry: entry
    });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}