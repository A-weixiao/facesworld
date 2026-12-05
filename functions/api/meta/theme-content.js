// GET  /api/meta/theme-content?path=drafts/xxx.css   读取板式 CSS 源码
// POST /api/meta/theme-content  { path, content }     保存板式 CSS 源码
// 权限：GET 需登录；POST 需登录，且仅板式作者或站长可写
//
// 板式 CSS 与预览页一一对应。预览页草稿路径为 xxx.css.html，
// 本接口据以定位作者信息。

import { json, requireLogin, readJsonBody } from '../../_lib/auth.js';
import { safeErrorText } from '../../_lib/util.js';
import { getInstallationToken, getFileRaw, getFileMeta, putFile } from '../../_lib/github.js';
import { getDraft } from '../../_lib/drafts.js';

const MAX_CONTENT = 200 * 1024;

// 模块级缓存，避免每次保存都去拉取 common.css
let _cachedClasses = null;
let _cacheTime = 0;
const CACHE_TTL = 60 * 60 * 1000; // 1 小时

// 动态获取 common.css 中的所有类名
async function getCommonClasses() {
  const now = Date.now();
  if (_cachedClasses && now - _cacheTime < CACHE_TTL) {
    return _cachedClasses;
  }

  try {
    const res = await fetch('https://facesworld.gn0.cc/css/common.css');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const css = await res.text();

    const classes = new Set();
    // 匹配 .class-name，排除 .5 这种数字
    const regex = /\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g;
    let match;
    while ((match = regex.exec(css)) !== null) {
      classes.add(match[1]);
    }

    // 手动补充一些常用的状态类和伪类
    ['active', 'disabled', 'open', 'hidden', 'hover', 'focus'].forEach((c) => classes.add(c));

    _cachedClasses = classes;
    _cacheTime = now;
    return classes;
  } catch (e) {
    console.warn('[theme-content] 获取 common.css 失败，跳过类名白名单校验:', e.message);
    return null; // 获取失败时不阻断，交给人审
  }
}

function isValidThemeCssPath(p) {
  return /^drafts\/[a-z0-9-]+\.css$/.test(p);
}

// 定位 CSS 对应的预览页草稿记录。作者与权限信息均以该记录为准。
async function getPreviewDraft(env, cssPath) {
  return await getDraft(env, cssPath + '.html');
}

export async function onRequestGet(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const url = new URL(request.url);
  const cssPath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  if (!isValidThemeCssPath(cssPath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const draft = await getPreviewDraft(env, cssPath);
    if (!draft) return json({ error: '找不到对应板式' }, 404);

    const token = await getInstallationToken(env);
    const content = await getFileRaw(token, cssPath);
    if (content === null) return json({ error: '板式文件不存在' }, 404);

    const isAuthor = draft.authorId === user.id;
    const canEdit = isAuthor || user.is_owner === true;

    return json({
      path: cssPath,
      content: content,
      title: draft.title || cssPath,
      authorId: draft.authorId,
      isAuthor: isAuthor,
      canEdit: canEdit,
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const cssPath = String(body.path || '')
    .trim()
    .replace(/^\//, '');
  const content = String(body.content == null ? '' : body.content);

  if (!isValidThemeCssPath(cssPath)) {
    return json({ error: '路径不合法' }, 400);
  }
  if (content.length > MAX_CONTENT) {
    return json({ error: '内容过大（上限 200 KB）' }, 413);
  }

  // AI 版式破坏性检测
  try {
    const prompt = `You are a CSS security reviewer. This CSS will be used as a site-wide theme.\nCheck if it uses CSS to maliciously hide structural content (e.g., applying 'display: none', 'visibility: hidden', or 'opacity: 0' directly to core layout classes like '.wiki-wrapper', '.page-container', or '.site-header').\nIf it is safe, reply with "SAFE". If it tries to hide the skeleton, reply with "UNSAFE: [reason]".`;

    const aiRes = await env.AI.run('@cf/meta/llama-3-8b-instruct', {
      prompt: prompt + '\n\nCSS:\n' + content.slice(0, 3000),
    });

    if ((aiRes.response || '').includes('UNSAFE')) {
      return json(
        {
          error: 'AI 检测到版式可能包含隐蔽的骨架遮挡规则，请修改后再提交。详情：' + aiRes.response,
        },
        400,
      );
    }
  } catch (e) {
    console.warn('[theme-content] AI 版式检测失败，跳过:', e.message);
  }

  try {
    const draft = await getPreviewDraft(env, cssPath);
    if (!draft) return json({ error: '找不到对应板式' }, 404);

    if (draft.authorId == null) {
      return json({ error: '缺少 authorId' }, 400);
    }
    if (draft.authorId !== user.id && !user.is_owner) {
      return json({ error: '只有作者或站长可以编辑' }, 403);
    }

    const token = await getInstallationToken(env);
    const meta = await getFileMeta(token, cssPath);
    if (!meta) return json({ error: '文件不存在' }, 404);

    const content = String(body.content == null ? '' : body.content);
    if (content.length > MAX_CONTENT) {
      return json({ error: '内容过大（上限 200 KB）' }, 413);
    }

    // ==========================================
    // 智能拦截 1：危险属性与外部资源
    // ==========================================
    if (/@import\s+/i.test(content)) {
      return json({ error: '版式 CSS 禁止使用 @import 引入外部资源' }, 400);
    }

    // 禁止外部 URL (允许 /local--files/ 相对路径和 data:image)
    const urlMatches = content.match(/url\((['"]?)(.*?)\1\)/gi);
    if (urlMatches) {
      for (const u of urlMatches) {
        if (/url\(['"]?(https?:)?\/\//i.test(u) && !u.includes('local--files')) {
          return json({ error: '版式禁止引用外部 URL 资源' }, 400);
        }
      }
    }

    // 拦截遮挡与交互劫持
    if (/position\s*:\s*fixed/i.test(content)) {
      return json({ error: '版式禁止使用 position: fixed，避免遮挡内容' }, 400);
    }
    if (/cursor\s*:\s*none/i.test(content)) {
      return json({ error: '版式禁止使用 cursor: none，避免破坏可用性' }, 400);
    }

    // 粗粒度防隐藏骨架（如果匹配到 display: none 且有核心类名）
    if (
      /display\s*:\s*none/i.test(content) &&
      /\.(wiki-wrapper|page-container|region-content|site-header|left-sidebar)/i.test(content)
    ) {
      return json({ error: '版式禁止隐藏页面基础骨架' }, 400);
    }

    // ==========================================
    // 智能拦截 2：动态白名单类名校验
    // ==========================================
    const allowedClasses = await getCommonClasses();
    if (allowedClasses) {
      const usedClasses = new Set();
      const classRegex = /\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g;
      let match;
      while ((match = classRegex.exec(content)) !== null) {
        usedClasses.add(match[1]);
      }

      for (const cls of usedClasses) {
        if (!allowedClasses.has(cls)) {
          return json(
            {
              error: `版式 CSS 中不能包含未在 common.css 中定义的新类名：.${cls}`,
            },
            400,
          );
        }
      }
    }

    // 智能拦截：版式 CSS 规则校验
    if (/@import\s+url/i.test(content) || /@import\s+['"]/i.test(content)) {
      return json({ error: '版式禁止使用 @import 引入外部资源' }, 400);
    }

    await putFile(
      token,
      cssPath,
      content,
      'Edit theme: ' + cssPath + ' (by ' + user.username + ')',
      meta.sha,
    );

    return json({ success: true, path: cssPath });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
