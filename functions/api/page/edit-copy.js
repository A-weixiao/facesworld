// POST /api/page/edit-copy  { path: "/xxx" }
// 权限：页面作者本人 / 站长
// 用途：在 drafts/ 下创建页面副本并写入 drafts 表，副本会出现在沙盒站，
//       用于向原作者提交修改建议
//
// 说明：编辑副本只从根目录页面创建。子站页面（sandbox/、download/ 等）
// 不在此接口的适用范围。沙盒站页面本身即位于沙盒站，无需创建副本。

import { json, requireLogin, readJsonBody } from '../../_lib/auth.js';
import { getInstallationToken, getFileRaw, putFile } from '../../_lib/github.js';
import { getPage } from '../../_lib/pages.js';
import { upsertDraft, scheduleDraftsMirror } from '../../_lib/drafts.js';
import { formatBeijingDate, isValidRootPagePath, isSandboxPath, safeErrorText } from '../../_lib/util.js';

export async function onRequest(context) {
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
    //
    // 这里原来写的是
    //     '.' + (srcExt || 'html').toLowerCase().replace('htm', 'html')
    // 而 'html'.replace('htm','html') 结果是 'htmll' —— 字符串替换是把
    // 匹配到的 'htm' 换成 'html'，不是"把 htm 归一成 html"。
    // 于是每个 .html 页面生成的编辑副本都是 xxx.htmll，随后被所有路径校验
    // （DRAFT_PATH_RE、page-content、submit-review、delete-page…）400 拒绝，
    // 变成删不掉也编辑不了的垃圾。
    //
    // 用显式映射，避免任何字符串替换的歧义。
    const srcExt = ((/\.(md|html?)$/i.exec(srcPath) || [])[1] || 'html').toLowerCase();
    const ext = srcExt === 'md' ? '.md' : '.html';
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
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
