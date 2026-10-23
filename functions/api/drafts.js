// GET  /api/drafts  列出所有草稿（D1）
// POST /api/drafts  创建草稿（D1 + GitHub 文件）
// 草稿 HTML 文件仍写 GitHub drafts/ 目录

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileMeta, putFile
} from '../_lib/github.js';
import {
  listDrafts, upsertDraft, scheduleDraftsMirror
} from '../_lib/drafts.js';

const DRAFTS_DIR = 'drafts';

// ============================================================
// 板式 CSS / 预览页生成器
// ============================================================

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

// 生成 xxx.css 初始内容：元数据注释头 + 空主题块
function buildThemeCss(themeId, meta) {
  return [
    '/*',
    ' * @theme-image: ' + meta.themeImage,
    ' * @theme-category: ' + meta.themeCategory,
    ' * @theme-desc: ' + (meta.themeDesc || ''),
    ' * @theme-title: ' + meta.themeTitle,
    ' * @theme-subtitle: ' + (meta.themeSubtitle || ''),
    ' */',
    '',
    '[data-theme="' + themeId + '"] {',
    '  /* 请输入文本 */',
    '}'
  ].join('\n');
}

// 生成 xxx.css.html 预览页
function buildThemePreviewHtml(themeId, meta) {
  const titleEsc = escHtml(meta.themeTitle);
  const subtitleEsc = escHtml(meta.themeSubtitle || '');
  const S = '<' + 'script';
  const E = '<' + '/' + 'script' + '>';

  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN" data-theme="' + themeId + '"',
    '      data-header-title="' + titleEsc + '"',
    '      data-header-subtitle="' + subtitleEsc + '">',
    '<head>',
    '  <meta charset="UTF-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">',
    '  <title>' + titleEsc + ' · Face\'s World维基</title>',
    '  ' + S + ' src="/js/theme-init.js">' + E,
    '  <link rel="preload" href="/fonts/InterVariable.woff2" as="font" type="font/woff2" crossorigin>',
    '  <link rel="stylesheet" href="/css/common.css">',
    '  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">',
    '  <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">',
    '  <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">',
    '  <link rel="manifest" href="/site.webmanifest">',
    '  <link rel="stylesheet" href="/css/' + themeId + '.css">',
    '</head>',
    '<body>',
    '  <aside class="left-sidebar" id="leftSidebar"></aside>',
    '  <button class="sidebar-toggle" id="sidebarToggle" aria-label="切换侧栏">',
    '    <span class="hamburger-box">',
    '      <span class="hamburger-line"></span>',
    '      <span class="hamburger-line"></span>',
    '      <span class="hamburger-line"></span>',
    '    </span>',
    '  </button>',
    '  <div class="wiki-wrapper">',
    '    <header class="site-header"></header>',
    '    <div class="page-container">',
    '      <div class="region-content" id="themeContent">',
    '        <div class="page-title">' + titleEsc + '</div>',
    '        <p>正在加载…</p>',
    '      </div>',
    '    </div>',
    '    <footer class="site-footer"></footer>',
    '  </div>',
    '  ' + S + ' src="/js/core.js">' + E,
    '  ' + S + ' src="/js/layout-sites.js">' + E,
    '  ' + S + ' src="/js/layout.js">' + E,
    '  ' + S + ' src="/js/content.js">' + E,
    '  ' + S + ' src="/js/account.js">' + E,
    '  ' + S + ' src="/js/theme-editor.js">' + E,
    '</body>',
    '</html>',
  ].join('\n');
}

// 生成 drafts/theme-xxx —— 板式展示页
// 正文是固定模板，作者不能改
function buildThemeShowcaseHtml(themeId, meta) {
  const titleEsc = escHtml(meta.themeTitle);
  const subtitleEsc = escHtml(meta.themeSubtitle || '');
  const imageEsc = escHtml(meta.themeImage);
  const S = '<' + 'script';
  const E = '<' + '/' + 'script' + '>';

  const bodyContent = [
    '        <div class="scp-image-block block-right">',
    '          <div class="image-wrap">',
    '            <img src="/local--files/' + imageEsc + '" alt="' + titleEsc + '板式预览图">',
    '          </div>',
    '          <div class="scp-image-caption">',
    '            鼠标悬浮在图片上方时可放大图片',
    '          </div>',
    '        </div>',
    '        <p>',
    '          <strong>Region <span class="inline-smile"><span class="eq">=</span><span class="paren">)</span></span>-1</strong> 类似于一座典型的西方城市。<s>道路呈街区状排列，每条道路上都分布着各种建筑。</s>它们用途多样，<i>并通过次干道，小巷，广场和停车场相互连接。</i>除公园外，<strong>region <span class="inline-smile"><span class="eq">=</span><span class="paren">)</span></span>-1</strong> 中不存在任何野外地形，<span style="text-decoration: underline;">也不存在大片森林或是平原。</span>',
    '        </p>',
    '',
    '        <div class="wiki-tabs">',
    '          <ul class="wiki-tabs-nav">',
    '            <li class="active"><a href="#" data-tab="tab-title">这是一个tab</a></li>',
    '            <li><a href="#" data-tab="tab-quote-block">这是第二个tab</a></li>',
    '            <li><a href="#" data-tab="tab-table-list">这是一个名字很长很长很长很长很长的tab</a></li>',
    '            <li><a href="#" data-tab="tab-collapse-image">最后一个</a></li>',
    '          </ul>',
    '',
    '          <div class="wiki-tabs-content">',
    '',
    '            <div class="wiki-tab-pane active" data-tab="tab-title">',
    '              <h1>一级标题</h1>',
    '              <h2>二级标题</h2>',
    '              <h3>三级标题</h3>',
    '            </div>',
    '',
    '            <div class="wiki-tab-pane" data-tab="tab-quote-block">',
    '              <div class="styled-quote">',
    '                <p>这是一个亮色引用块。<br>用于引用文字或突出显示内容。</p>',
    '              </div>',
    '              <div class="dark-styled-quote">',
    '                <p>这是一个暗色引用块。<br>适用于深色背景下的引用。</p>',
    '              </div>',
    '',
    '              <hr class="hr-divider">',
    '',
    '              <div class="lightblock">',
    '                <p>这是一个亮色区块。<br>适用于需要轻度强调的内容。</p>',
    '              </div>',
    '              <div class="darkblock">',
    '                <p>这是一个暗色区块。<br>适用于需要重度强调或深色背景的内容。</p>',
    '              </div>',
    '            </div>',
    '',
    '            <div class="wiki-tab-pane" data-tab="tab-table-list">',
    '              <table class="wiki-content-table">',
    '                <tr><th>表头 1</th><th>表头 2</th><th>表头 3</th></tr>',
    '                <tr><td>单元格 1-1</td><td>单元格 1-2</td><td>单元格 1-3</td></tr>',
    '                <tr><td>单元格 2-1</td><td>单元格 2-2</td><td>单元格 2-3</td></tr>',
    '                <tr><td colspan="3">跨列单元格</td></tr>',
    '              </table>',
    '',
    '              <hr class="hr-divider">',
    '',
    '              <p><strong>无序列表</strong></p>',
    '              <ul>',
    '                <li>列表项一</li>',
    '                <li>列表项二',
    '                  <ul>',
    '                    <li>嵌套列表项 2.1</li>',
    '                    <li>嵌套列表项 2.2</li>',
    '                  </ul>',
    '                </li>',
    '                <li>列表项三</li>',
    '              </ul>',
    '',
    '              <p><strong>有序列表</strong></p>',
    '              <ol>',
    '                <li>第一项</li>',
    '                <li>第二项</li>',
    '                <li>第三项</li>',
    '              </ol>',
    '            </div>',
    '',
    '            <div class="wiki-tab-pane" data-tab="tab-collapse-image">',
    '',
    '              <div class="collapsible-block">',
    '                <div class="collapsible-block-folded">',
    '                  <a class="collapsible-block-link" href="javascript:;">点击展开查看内容</a>',
    '                </div>',
    '                <div class="collapsible-block-unfolded" style="display:none;">',
    '                  <div class="collapsible-block-unfolded-link">',
    '                    <a class="collapsible-block-link" href="javascript:;">收起</a>',
    '                  </div>',
    '                  <div class="collapsible-block-content">',
    '                    <p>折叠块的内容。</p>',
    '                  </div>',
    '                </div>',
    '              </div>',
    '',
    '              <hr class="hr-divider">',
    '',
    '              <p>上方使用了分隔线（hr-divider）。</p>',
    '            </div>',
    '',
    '          </div>',
    '        </div>'
  ].join('\n');

  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN" data-theme="' + themeId + '"',
    '      data-header-title="' + titleEsc + '"',
    '      data-header-subtitle="' + subtitleEsc + '">',
    '<head>',
    '  <meta charset="UTF-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">',
    '  <title>' + titleEsc + '板式 · Face\'s World维基</title>',
    '  ' + S + ' src="/js/theme-init.js">' + E,
    '  <link rel="preload" href="/fonts/InterVariable.woff2" as="font" type="font/woff2" crossorigin>',
    '  <link rel="stylesheet" href="/css/common.css">',
    '  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">',
    '  <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">',
    '  <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">',
    '  <link rel="manifest" href="/site.webmanifest">',
    '  <link rel="stylesheet" href="/css/' + themeId + '.css">',
    '</head>',
    '<body>',
    '  <aside class="left-sidebar" id="leftSidebar"></aside>',
    '  <button class="sidebar-toggle" id="sidebarToggle" aria-label="切换侧栏">',
    '    <span class="hamburger-box">',
    '      <span class="hamburger-line"></span>',
    '      <span class="hamburger-line"></span>',
    '      <span class="hamburger-line"></span>',
    '    </span>',
    '  </button>',
    '  <div class="wiki-wrapper">',
    '    <header class="site-header"></header>',
    '    <div class="page-container">',
    '      <div class="region-content">',
    bodyContent,
    '      </div>',
    '    </div>',
    '    <footer class="site-footer"></footer>',
    '  </div>',
    '  ' + S + ' src="/js/core.js">' + E,
    '  ' + S + ' src="/js/layout-sites.js">' + E,
    '  ' + S + ' src="/js/layout.js">' + E,
    '  ' + S + ' src="/js/content.js">' + E,
    '  ' + S + ' src="/js/account.js">' + E,
    '</body>',
    '</html>'
  ].join('\n');
}

// 把标题里的 =) =( =| =∫ 转成脸图案的 HTML
// 只在 <page-title> 里用 —— <title> 标签里不能放 HTML
function renderFaceInTitle(escapedTitle) {
  return escapedTitle.replace(/=(\)|\(|\||∫)/g, function(m, sym) {
    if (sym === ')') {
      return '<span class="inline-smile"><span class="eq">=</span><span class="paren">)</span></span>';
    }
    if (sym === '(') {
      return '<span class="inline-cry"><span class="eq">=</span><span class="paren">(</span></span>';
    }
    if (sym === '|') {
      return '<span class="inline-flat"><span class="eq">=</span><span class="pipe">|</span></span>';
    }
    if (sym === '∫') {
      return '<span class="inline-joycry"><span class="eq">=</span><span class="mouth-char">∫</span></span>';
    }
    return m;
  });
}

function buildDraftHtml(title, theme) {
  const plainTitle = String(title || '').replace(/<[^>]*>/g, '');
  const titleEsc = plainTitle.replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });

  // theme 为空 → 默认板式（data-theme="dark"，允许用户切深浅）
  // theme 非空 → 特殊板式，写 data-theme 并加载对应 CSS
  const themeId = theme ? String(theme).trim() : 'dark';
  const themeLink = theme
    ? `  <link rel="stylesheet" href="/css/${themeId}.css">\n`
    : '';

  const S = '<' + 'script';
  const E = '<' + '/' + 'script' + '>';

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="${themeId}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>${titleEsc} · Face's World维基</title>
  <meta name="description" content="Face's World维基 - ${titleEsc}">
  ${S} src="/js/theme-init.js">${E}
  <link rel="preload" href="/fonts/InterVariable.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/css/common.css">
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
  <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
  <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">
  <link rel="manifest" href="/site.webmanifest">
${themeLink}  <!-- STYLE_START -->
  <!-- STYLE_END -->
</head>
<body>

  <aside class="left-sidebar" id="leftSidebar"></aside>

  <button class="sidebar-toggle" id="sidebarToggle" aria-label="切换侧栏">
    <span class="hamburger-box">
      <span class="hamburger-line"></span>
      <span class="hamburger-line"></span>
      <span class="hamburger-line"></span>
    </span>
  </button>

  <div class="wiki-wrapper">
    <header class="site-header"></header>

    <div class="page-container">
      <div class="region-content">
        <div class="page-title">${renderFaceInTitle(titleEsc)}</div>
        <!-- EDIT_START -->
        <!-- EDIT_END -->
      </div>
    </div>

    <footer class="site-footer"></footer>
  </div>

  ${S} src="/js/core.js">${E}
  ${S} src="/js/layout-sites.js">${E}
  ${S} src="/js/layout.js">${E}
  ${S} src="/js/content.js">${E}
  ${S} src="/js/account.js">${E}
  ${S} src="/js/page-actions.js">${E}
  <!-- SCRIPT_START -->
  <!-- SCRIPT_END -->
</body>
</html>`;
}

function formatDate(d) {
  const pad = function(n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
         ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

// CORS 头（sandbox 同源用不上，保留以防跨域调试）
function corsHeaders(env) {
  return {
    'Access-Control-Allow-Origin': env.SANDBOX_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  };
}

export async function onRequest(context) {
  const { request, env } = context;
  const cors = corsHeaders(env);

  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: cors });
  }

  // GET 不需要登录；POST 需要
  const user = await getUserFromRequest(request, env);
  if (request.method !== 'GET' && !user) {
    return json({ error: '请先登录' }, 401, cors);
  }

  try {
    if (request.method === 'GET') {
      const drafts = await listDrafts(env);
      return new Response(JSON.stringify(drafts), {
        headers: Object.assign({}, cors, {
          'Content-Type': 'application/json; charset=utf-8'
        })
      });
    }

    if (request.method === 'POST') {
      const body = await request.json();
      const type = String(body.type || 'page').trim();
      const fileName = (body.fileName || '').trim();
      const tags = Array.isArray(body.tags) ? body.tags : [];

      if (!fileName) return json({ error: '缺少文件名' }, 400, cors);

      // ---------- 板式 ----------
      if (type === 'theme') {
        if (!/^[a-z0-9-]+\.css$/.test(fileName)) {
          return json({ error: '板式文件名必须以 .css 结尾，且只含小写字母、数字、连字符' }, 400, cors);
        }

        const themeId = fileName.replace(/\.css$/, '');
        const themeImage = String(body.themeImage || '').trim();
        const themeCategory = String(body.themeCategory || '').trim();
        const themeDesc = String(body.themeDesc || '').trim();
        const themeTitle = String(body.themeTitle || '').trim();
        const themeSubtitle = String(body.themeSubtitle || '').trim();

        if (!themeImage) return json({ error: '缺少展示图片' }, 400, cors);
        if (!themeCategory) return json({ error: '缺少板式分类' }, 400, cors);
        if (!themeTitle) return json({ error: '缺少板式主标题' }, 400, cors);

        const token = await getInstallationToken(env);
        const cssPath = DRAFTS_DIR + '/' + fileName;
        const htmlPath = cssPath + '.html';
        const showcasePath = DRAFTS_DIR + '/theme-' + themeId + '.html';

        if (await getFileMeta(token, cssPath)) {
          return json({ error: '同名板式已存在' }, 409, cors);
        }
        if (await getFileMeta(token, htmlPath)) {
          return json({ error: '同名预览页已存在' }, 409, cors);
        }
        const existingDraft = await env.DB.prepare(
          'SELECT path FROM drafts WHERE path = ?'
        ).bind(htmlPath).first();
        if (existingDraft) {
          return json({ error: '同名板式已在索引中' }, 409, cors);
        }

        const meta = { themeImage, themeCategory, themeDesc, themeTitle, themeSubtitle };

        await putFile(token, cssPath, buildThemeCss(themeId, meta),
          'Add theme css: ' + fileName + ' (by ' + user.username + ')');
        await putFile(token, htmlPath, buildThemePreviewHtml(themeId, meta),
          'Add theme preview: ' + fileName + '.html (by ' + user.username + ')');
        await putFile(token, showcasePath, buildThemeShowcaseHtml(themeId, meta),
          'Add theme showcase: theme-' + themeId + '.html (by ' + user.username + ')');

        const now = formatDate(new Date());

        // 预览页：临时物，不挂标签
        const entry = {
          id: 'draft-' + themeId,
          path: htmlPath,
          title: themeTitle,
          tags: [],
          date: now,
          status: 'revision',
          author: user.username,
          authorId: user.id
        };
        await upsertDraft(env, entry);

        // 板式展示页：正式草稿，挂标签
        const showcaseEntry = {
          id: 'draft-theme-showcase-' + themeId,
          path: showcasePath,
          title: themeTitle + '（板式展示）',
          tags: ['功能', '板式'],
          date: now,
          status: 'revision',
          author: user.username,
          authorId: user.id
        };
        await upsertDraft(env, showcaseEntry);

        scheduleDraftsMirror(token, env, context);

        return json({
          success: true,
          entry: entry,
          showcaseEntry: showcaseEntry,
          cssPath: cssPath,
          previewPath: htmlPath,
          showcasePath: showcasePath
        }, 200, cors);
      }

      // ---------- 页面 ----------
      if (!/^[a-z0-9-]+(\.[a-z0-9]+)?$/.test(fileName)) {
        return json({ error: '文件名不合法' }, 400, cors);
      }

      // 目标站。仅站长可指定子站，普通用户固定为 main。
      // 子站页面在发布时写入对应目录前缀，草稿文件本身仍保存在 drafts/。
      const VALID_TARGETS = ['main', 'sandbox', 'download', 'admin', 'other'];
      let targetSite = String(body.target || 'main').trim();
      if (VALID_TARGETS.indexOf(targetSite) === -1) {
        return json({ error: '目标站不合法' }, 400, cors);
      }
      if (targetSite !== 'main' && !user.is_owner) {
        return json({ error: '只有站长可以指定子站' }, 403, cors);
      }

      const finalName = /\.html?$/i.test(fileName) ? fileName : fileName + '.html';
      const draftPath = DRAFTS_DIR + '/' + finalName;
      const baseName  = finalName.replace(/\.html?$/i, '');
      const title     = (body.title || '').trim();

      // 板式：只允许小写字母、数字、连字符；空串表示默认板式
      let theme = String(body.theme || '').trim().toLowerCase();
      if (theme && !/^[a-z0-9-]+$/.test(theme)) {
        return json({ error: '板式名称不合法' }, 400, cors);
      }
      // "dark" / "light" 是默认板式的内部值，不应作为 theme 传入
      if (theme === 'dark' || theme === 'light') theme = '';

      const token = await getInstallationToken(env);

      if (await getFileMeta(token, draftPath)) {
        return json({ error: '同名草稿已存在' }, 409, cors);
      }
      const existingDraft = await env.DB.prepare(
        'SELECT path FROM drafts WHERE path = ?'
      ).bind(draftPath).first();
      if (existingDraft) {
        return json({ error: '同名草稿已在索引中' }, 409, cors);
      }

      const htmlContent = buildDraftHtml(title || baseName, theme);
      await putFile(token, draftPath, htmlContent,
        'Add draft: ' + finalName + ' (by ' + user.username + ')');

      const entry = {
        id: 'draft-' + baseName,
        path: draftPath,
        title: title || baseName,
        tags: tags,
        date: formatDate(new Date()),
        status: 'revision',
        author: user.username,
        authorId: user.id,
        theme: theme,
        target: targetSite
      };

      await upsertDraft(env, entry);
      scheduleDraftsMirror(token, env, context);

      return json({ success: true, entry: entry }, 200, cors);
    }

    return json({ error: 'Method not allowed' }, 405, cors);

  } catch (e) {
    return json({ error: e.message || String(e) }, 500, cors);
  }
}