// POST /api/page/edit-copy  { path: "/xxx" }
// 权限：页面作者本人 / 站长
// 用途：在 drafts/ 下创建页面副本并写入 drafts 表，副本会出现在沙盒站，
//       用于向原作者提交修改建议
//
// 说明：编辑副本只从根目录页面创建。子站页面（sandbox/、download/ 等）
// 不在此接口的适用范围。沙盒站页面本身即位于沙盒站，无需创建副本。
//
// 板式页面（theme_xxx.html）是特例：正文不可改，能改的是同一份板式的
// CSS。所以这里的副本包含两个文件 —— 展示页副本与 CSS 副本 —— 且展示页
// 副本的样式链接指回草稿 CSS。这样作者在沙盒站打开的就是"能看效果、
// 改的是样式"的那一页，与未发布板式的编辑体验一致。

import { requireLogin } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { getInstallationToken, getFileRaw, getFileMeta, putFile, deleteFile } from '../../_lib/github.js';
import { getPage } from '../../_lib/pages.js';
import { upsertDraft, deleteDraft, scheduleDraftsMirror } from '../../_lib/drafts.js';
import { formatBeijingDate, isValidRootPagePath, isSandboxPath, safeErrorText } from '../../_lib/util.js';
import { sanitizeAuthorHtml } from '../../_lib/content-safety.js';

// 已上线的板式展示页：根目录 theme_<id>.html。
const PUBLISHED_THEME_RE = /^theme_([a-z0-9-]+)\.html?$/i;

// 板式 CSS 缺失时的兜底内容（内置板式 faces-world 就没有源码文件）。
// 至少要把 @theme-title 写上，否则发布时 publishTheme 会直接拒收。
function buildStarterThemeCss(themeId, meta) {
  const safe = function (v) {
    return String(v == null ? '' : v)
      .replace(/\*\//g, '*\\/')
      .replace(/[\r\n]+/g, ' ')
      .trim();
  };

  return `/*
 * @theme-image: ${safe(meta.image)}
 * @theme-category: ${safe(meta.category)}
 * @theme-desc: ${safe(meta.desc)}
 * @theme-title: ${safe(meta.title)}
 * @theme-subtitle: ${safe(meta.subtitle)}
 */

[data-theme="${themeId}"] {
  /* 在这里写这个板式的样式 */
}
`;
}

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

    // ---------- 板式 ----------
    const themeMatch = PUBLISHED_THEME_RE.exec(srcPath);
    if (themeMatch) {
      return await createThemeEditCopy(env, context, token, user, record, themeMatch[1]);
    }

    const srcContent = await getFileRaw(token, srcPath);
    if (srcContent === null) return json({ error: '源文件不存在' }, 404);
    const safeContent = sanitizeAuthorHtml(srcContent);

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
      safeContent,
      'Edit copy of ' + srcPath + ' (by ' + user.username + ')',
    );

    let theme = '';
    const dataThemeMatch = safeContent.match(/<html[^>]*\sdata-theme="([^"]+)"/);
    if (dataThemeMatch) {
      const t = dataThemeMatch[1];
      if (t !== 'dark' && t !== 'light') theme = t;
    }

    const entry = {
      id: 'draft-' + draftName.replace(/\.html?$/i, ''),
      path: draftPath,
      title: (record.title || baseName) + '（编辑副本）',
      tags: Array.isArray(record.tags) ? record.tags.slice() : [],
      date: formatBeijingDate(),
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

// 为已上线的板式创建编辑副本。
//
// 与普通页面副本的区别只有一处：正文（展示页）不是作者的编辑对象，
// 真正要改的是 CSS。所以副本写成 drafts/theme_<id>.html 与 drafts/<id>.css，
// 后者由 api/meta/theme-edit.js 认领。
//
// 展示页副本里的样式链接要从 /css/<id>.css 改回 /drafts/<id>.css，
// 否则作者在沙盒站看到的仍是线上那份样式，改了草稿 CSS 也看不到效果。
async function createThemeEditCopy(env, context, token, user, record, themeId) {
  const showcaseDraftPath = 'drafts/theme_' + themeId + '.html';
  const cssDraftPath = 'drafts/' + themeId + '.css';

  const showcaseSrc = await getFileRaw(token, 'theme_' + themeId + '.html');
  if (showcaseSrc === null) return json({ error: '源文件不存在' }, 404);

  const showcaseDraft = sanitizeAuthorHtml(showcaseSrc).replace(
    new RegExp('href="/css/' + themeId + '\\.css"'),
    'href="/drafts/' + themeId + '.css"',
  );

  // 内置板式可能没有 CSS 源文件，此时用一份带元数据头的空壳顶上，
  // 至少保证发布链路要的 @theme-title 存在。
  let cssDraft = await getFileRaw(token, 'css/' + themeId + '.css');
  if (cssDraft === null) {
    cssDraft = buildStarterThemeCss(themeId, {
      image: '',
      category: '',
      desc: '',
      title: String(record.title || themeId).replace(/板式$/, ''),
      subtitle: '',
    });
  }

  const written = [];
  try {
    await putFile(
      token,
      cssDraftPath,
      cssDraft,
      'Theme edit copy of css/' + themeId + '.css (by ' + user.username + ')',
    );
    written.push(cssDraftPath);

    await putFile(
      token,
      showcaseDraftPath,
      showcaseDraft,
      'Theme edit copy of theme_' + themeId + '.html (by ' + user.username + ')',
    );
    written.push(showcaseDraftPath);
  } catch (e) {
    for (let i = written.length - 1; i >= 0; i--) {
      try {
        const m = await getFileMeta(token, written[i]);
        if (m) await deleteFile(token, written[i], 'Rollback theme edit-copy: ' + written[i], m.sha);
      } catch (e2) {
        console.error('[edit-copy] 回滚板式副本失败:', written[i], e2 && e2.message);
      }
    }
    return json({ error: '创建板式编辑副本失败：' + safeErrorText(e) }, 500);
  }

  const entry = {
    id: 'draft-theme-showcase-' + themeId,
    path: showcaseDraftPath,
    title: String(record.title || themeId).replace(/（编辑副本）\s*$/, '') + '（编辑副本）',
    tags: Array.isArray(record.tags) ? record.tags.slice() : ['功能', '板式'],
    date: formatBeijingDate(),
    author: user.username,
    authorId: user.id,
  };

  try {
    await upsertDraft(env, entry);
  } catch (e) {
    try {
      await deleteDraft(env, showcaseDraftPath);
    } catch (e2) {
      console.error('[edit-copy] 回滚板式索引失败:', e2 && e2.message);
    }
    for (let i = written.length - 1; i >= 0; i--) {
      try {
        const m = await getFileMeta(token, written[i]);
        if (m) await deleteFile(token, written[i], 'Rollback theme edit-copy: ' + written[i], m.sha);
      } catch (e2) {
        console.error('[edit-copy] 回滚板式副本文件失败:', written[i], e2 && e2.message);
      }
    }
    return json({ error: '创建板式编辑副本失败：' + safeErrorText(e) }, 500);
  }

  scheduleDraftsMirror(token, env, context);

  return json({
    success: true,
    theme: true,
    themeId: themeId,
    draftPath: showcaseDraftPath,
    cssPath: cssDraftPath,
    entry: entry,
  });
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
