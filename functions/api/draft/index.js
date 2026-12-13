// GET  /api/draft  列出所有草稿（D1）
// POST /api/draft  创建草稿（D1 + GitHub 文件）
// 权限：GET 公开；POST 需登录（指定非 main 目标站时需站长）

import { getUserFromRequest, json } from '../../_lib/auth.js';
import { safeErrorText, formatBeijingDate } from '../../_lib/util.js';
import { getInstallationToken, getFileMeta, putFile, deleteFile } from '../../_lib/github.js';
import { listDrafts, upsertDraft, deleteDraft, scheduleDraftsMirror } from '../../_lib/drafts.js';
import { getPage } from '../../_lib/pages.js';
import { checkRateLimit } from '../../_lib/ratelimit.js';

const DRAFTS_DIR = 'drafts';

// 目标站白名单。main 写根目录，其余写对应前缀目录。
// 子站页面仅站长可创建。
const VALID_TARGETS = ['main', 'sandbox', 'download', 'admin', 'other'];

// 标签限制。与 api/page/tags.js 保持同一口径，否则草稿创建会成为
// 绕过标签审核的后门（那边新标签要过 tag_reviews，这边不能随便塞）。
const MAX_TAGS = 20;
const MAX_TAG_LENGTH = 30;
const TAG_CHAR_RE = /^[\u4e00-\u9fa5a-zA-Z0-9_-]+$/;
// 保留字：这两个词是归档标记，不能当普通标签用
const RESERVED_KEYWORDS = ['旧', '保留'];

/**
 * 校验草稿标签。返回错误文案，或 null 表示通过。
 */
function validateTags(raw) {
  const list = (Array.isArray(raw) ? raw : [])
    .map(function (t) {
      return String(t == null ? '' : t).trim();
    })
    .filter(function (t) {
      return t !== '';
    });

  if (list.length > MAX_TAGS) {
    return '标签最多 ' + MAX_TAGS + ' 个';
  }

  const seen = {};
  for (let i = 0; i < list.length; i++) {
    const t = list[i];

    if (t.length > MAX_TAG_LENGTH) {
      return '标签「' + t + '」超过 ' + MAX_TAG_LENGTH + ' 个字';
    }
    if (!TAG_CHAR_RE.test(t)) {
      return '标签「' + t + '」含有不允许的字符（只能中文、字母、数字、下划线、连字符）';
    }
    for (let k = 0; k < RESERVED_KEYWORDS.length; k++) {
      if (t.indexOf(RESERVED_KEYWORDS[k]) !== -1) {
        return '标签「' + t + '」含有保留字「' + RESERVED_KEYWORDS[k] + '」';
      }
    }
    if (seen[t]) return '标签「' + t + '」重复';
    seen[t] = 1;
  }

  return null;
}

// ============================================================
// HTML 工具
// ============================================================

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

// 把标题中的 =) =( =| =∫ 转为内联表情 HTML
//
// 仅用于 <h1> 内部。<title> 标签内不能放 HTML，因此 <title>
// 使用纯文本转义后的标题。
function renderFaceInTitle(escapedTitle) {
  return escapedTitle.replace(/=(\)|\(|\||∫)/g, function (m, sym) {
    if (sym === ')') {
      return '<span class="face-icon face-smile"><span class="eq">=</span><span class="mouth">)</span></span>';
    }
    if (sym === '(') {
      return '<span class="face-icon face-smile"><span class="eq">=</span><span class="mouth">(</span></span>';
    }
    if (sym === '|') {
      return '<span class="face-icon face-smile"><span class="eq">=</span><span class="mouth">|</span></span>';
    }
    if (sym === '∫') {
      return '<span class="face-icon face-smile"><span class="eq">=</span><span class="mouth">∫</span></span>';
    }
    return m;
  });
}

// ============================================================
// 板式相关文件的生成
// ============================================================

// 生成板式 CSS 的初始内容：元数据注释头 + 空主题块
/**
 * 把一段用户文本压成"放进 CSS 注释里也逃不出去"的形式。
 *
 * 为什么必须做：下面 buildThemeCss 把 themeTitle 等字段直接拼进注释块。
 * 只要其中一个值含注释结束符（星号加斜杠），注释就提前闭合，
 * 后面的内容变成**真正的 CSS 规则**，随板式发布进入 /css/<id>.css 并在
 * 全站生效 —— 绕过 /api/meta/theme-content 的全部安全检测
 * （@import、外部 url()、display:none + 核心类名、AI 扫描）。
 *
 * 所以这里：
 *   1. 把注释结束符打散，使其无法闭合注释
 *   2. 换行压成空格，避免值把注释结构撑歪
 */
function cssCommentSafe(v) {
  return String(v == null ? '' : v)
    .replace(/\*\//g, '*\\/')
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

function buildThemeCss(themeId, meta) {
  return `/*
 * @theme-image: ${cssCommentSafe(meta.themeImage)}
 * @theme-category: ${cssCommentSafe(meta.themeCategory)}
 * @theme-desc: ${cssCommentSafe(meta.themeDesc)}
 * @theme-title: ${cssCommentSafe(meta.themeTitle)}
 * @theme-subtitle: ${cssCommentSafe(meta.themeSubtitle)}
 */

[data-theme="${themeId}"] {
  /* 请输入文本 */
}
`;
}

// 生成板式预览页（drafts/xxx.css.html）
//
// 预览页供作者编辑 CSS 时实时查看效果。作者访问时渲染编辑器，
// 非作者访问时仅显示 CSS 源码。
function buildThemePreviewHtml(themeId, meta) {
  const titleEsc = escHtml(meta.themeTitle);
  const subtitleEsc = escHtml(meta.themeSubtitle || '');

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="${themeId}"
      data-header-title="${titleEsc}"
      data-header-subtitle="${subtitleEsc}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>${titleEsc} · Face's World维基</title>
  <meta name="description" content="Face's World维基 - ${titleEsc}">
  <script src="/js/theme-init.js"></script>
  <link rel="preload" href="/fonts/InterVariable.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/css/common.css">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
  <link rel="manifest" href="/site.webmanifest">
  <link rel="stylesheet" href="/drafts/${themeId}.css">
</head>
<body>
  <aside class="left-sidebar" id="leftSidebar"></aside>
  <button class="sidebar-toggle" id="sidebarToggle" aria-label="切换侧栏">
  </button>
  <div class="wiki-wrapper">
    <header class="site-header"></header>
    <main class="page-container">
      <div class="region-content" id="themeContent">
        <h1>${titleEsc}</h1>
        <p>正在加载…</p>
      </div>
      <div id="fw-license-root"></div>
    </main>
    <footer class="site-footer"></footer>
  </div>

  <script src="/js/boot.js" data-preset="theme-preview"></script>
</body>
</html>`;
}

// 生成板式展示页（drafts/theme-xxx.html）
//
// 展示页正文为固定模板，作者不可修改。上线后该页面被复制到根目录，
// 作为板式总览中的预览页。
function buildThemeShowcaseHtml(themeId, meta) {
  const titleEsc = escHtml(meta.themeTitle);
  const subtitleEsc = escHtml(meta.themeSubtitle || '');
  const imageEsc = escHtml(meta.themeImage);

  // 展示页正文为 100 余行纯静态 HTML，无变量插值。此处保留数组 join
  // 而非模板字符串，以便逐行阅读与修改。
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
    '          <strong>Region <span class="face-icon face-smile"><span class="eq">=</span><span class="mouth">)</span></span>-1</strong> 类似于一座典型的西方城市。<s>道路呈街区状排列，每条道路上都分布着各种建筑。</s>它们用途多样，<i>并通过次干道，小巷，广场和停车场相互连接。</i>除公园外，<strong>region <span class="face-icon face-smile"><span class="eq">=</span><span class="mouth">)</span></span>-1</strong> 中不存在任何野外地形，<span style="text-decoration: underline;">也不存在大片森林或是平原。</span>',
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
    '              <details class="collapsible-block">',
    '                <summary>点击展开查看内容</summary>',
    '                <div class="collapsible-content">',
    '                  <p>折叠块的内容。</p>',
    '                </div>',
    '              </details>',
    '',
    '              <hr class="hr-divider">',
    '',
    '              <p>上方使用了分隔线（hr-divider）。</p>',
    '            </div>',
    '',
    '          </div>',
    '        </div>',
  ].join('\n');

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="${themeId}"
      data-header-title="${titleEsc}"
      data-header-subtitle="${subtitleEsc}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>${titleEsc}板式 · Face's World维基</title>
  <meta name="description" content="Face's World维基 - ${titleEsc}">
  <script src="/js/theme-init.js"></script>
  <link rel="preload" href="/fonts/InterVariable.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/css/common.css">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
  <link rel="manifest" href="/site.webmanifest">
  <link rel="stylesheet" href="/drafts/${themeId}.css">
</head>
<body>
  <aside class="left-sidebar" id="leftSidebar"></aside>
  <button class="sidebar-toggle" id="sidebarToggle" aria-label="切换侧栏">
  </button>
  <div class="wiki-wrapper">
    <header class="site-header"></header>
    <main class="page-container">
      <div class="region-content">
${bodyContent}
      </div>
      <div id="fw-license-root"></div>
    </main>
    <footer class="site-footer"></footer>
  </div>

  <script src="/js/boot.js" data-preset="page"></script>
</body>
</html>`;
}

// ============================================================
// 普通草稿的生成
// ============================================================

// 生成草稿页 HTML。title 中的 HTML 标签先被剥离，再转义。
// theme 为空时使用默认板式（data-theme="dark"，允许用户切换深浅）。
// theme 非空时写入 data-theme 并加载对应 CSS。
function buildDraftHtml(title, theme) {
  const plainTitle = String(title || '').replace(/<[^>]*>/g, '');
  const titleEsc = escHtml(plainTitle);

  const themeId = theme ? String(theme).trim() : 'dark';
  const themeLink = theme ? `  <link rel="stylesheet" href="/css/${themeId}.css">\n` : '';

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="${themeId}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>${titleEsc} · Face's World维基</title>
  <meta name="description" content="Face's World维基 - ${titleEsc}">
  <script src="/js/theme-init.js"></script>
  <link rel="preload" href="/fonts/InterVariable.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/css/common.css">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
  <link rel="manifest" href="/site.webmanifest">
${themeLink}  <!-- STYLE_START -->

  <!-- STYLE_END -->
</head>
<body>

  <aside class="left-sidebar" id="leftSidebar"></aside>

  <button class="sidebar-toggle" id="sidebarToggle" aria-label="切换侧栏">
  </button>

  <div class="wiki-wrapper">
    <header class="site-header"></header>

    <main class="page-container">
      <div class="region-content">
        <h1>${renderFaceInTitle(titleEsc)}</h1>
        <!-- EDIT_START -->

        <!-- EDIT_END -->
      </div>
      <div id="fw-license-root"></div>
    </main>
    <footer class="site-footer"></footer>
  </div>

  <script src="/js/boot.js" data-preset="page"></script>
</body>
</html>`;
}

// ============================================================
// 工具
// ============================================================

// 草稿日期统一用北京时间。
//
// 原先用 d.getFullYear()/getHours() 这类"本地时间"方法，而 Workers 运行时
// 的时区是 UTC —— 于是 drafts.date 比 pages.date 整整早 8 小时（后者走
// _lib/util.js 的 formatBeijingDate）。同一次发布，草稿列表与主站列表的
// 日期对不上，排序基准也不一致。
//
// 这里直接复用 _lib 里那份实现（固定 +8，不依赖运行时时区）。
function formatDate(d) {
  return formatBeijingDate(d instanceof Date ? d.getTime() : d);
}

function corsHeaders(env) {
  return {
    'Access-Control-Allow-Origin': env.SANDBOX_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

// ============================================================
// 主流程
// ============================================================

export async function onRequest(context) {
  const { request, env } = context;
  const cors = corsHeaders(env);

  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: cors });
  }

  const user = await getUserFromRequest(request, env);
  if (request.method !== 'GET' && !user) {
    return json({ error: '请先登录' }, 401, cors);
  }

  // 创建草稿/板式的限流。
  //
  // 每次创建要写 1~3 个 GitHub 文件 + 1~2 条 D1 记录，是本站最重的写操作。
  // 之前完全没有限流：一个脚本换个文件名就能无上限刷，把 GitHub Contents
  // API 配额和提交历史都打满。
  //
  // 阈值按用户计：10 分钟 10 次。正常创作远到不了，脚本刷会立刻撞墙。
  // 放在鉴权之后 —— 只有登录用户才有 userId 可作限流键。
  if (request.method === 'POST' && user) {
    const rl = await checkRateLimit(env, 'draft-create:' + user.id, 10 * 60 * 1000, 10, context);
    if (!rl.ok) {
      return json({ error: '创建过于频繁，请稍后再试' }, 429, cors);
    }
  }

  try {
    if (request.method === 'GET') {
      // 草稿列表保持公开。
      //
      // 这里曾改成"未登录返回空、普通用户只看自己的" —— 已经回退。
      // 理由：沙盒站的草稿列表是**公开作品展示区**，游客应该能看到
      // 有哪些草稿、作者是谁、处于什么状态。要求登录才能看列表会让
      // 沙盒站失去展示作用。
      //
      // 与之配套的是 sandbox 站 /drafts/xxx.html 的静态访问也放开：
      // 能看到列表却打不开任何一篇，没有意义。
      //
      // 如果将来确实需要私密草稿，正确做法是加一个 status = 'private'
      // 之类的字段按行过滤，而不是按身份整表拦截。
      const drafts = await listDrafts(env);

      return new Response(JSON.stringify(drafts), {
        headers: Object.assign({}, cors, {
          'Content-Type': 'application/json; charset=utf-8',
        }),
      });
    }

    if (request.method === 'POST') {
      const body = await request.json();
      const type = String(body.type || 'page').trim();
      const rawFileName = (body.fileName || '').trim();
      const rawTags = Array.isArray(body.tags) ? body.tags : [];

      if (!rawFileName) return json({ error: '缺少文件名' }, 400, cors);

      // 文件名的后缀由系统自动加，用户手写才算不合法。
      //
      // 之前的规则很乱：允许 `x.css` 变成 `drafts/x.css.html`（板式预览页形状）、
      // 允许 `x.htm` 原样落库但之后所有端点都不认、`.md` 被静默改名。
      // 现在统一成一条：
      //
      //   用户只写「名字」，不含任何点。
      //   页面 → 自动加 `.html`；板式 → 自动加 `.css`。
      //   手写了 `.html` / `.css` / 其它后缀，一律按文件名不合法处理。
      //
      // 这样用户看到的和落库的永远一致，也不会再产生"建得出来但用不了"的草稿。
      if (rawFileName.indexOf('.') !== -1) {
        return json(
          {
            error:
              type === 'theme'
                ? '文件名不能包含点和后缀（.css 由系统自动添加）'
                : '文件名不能包含点和后缀（.html 由系统自动添加）',
          },
          400,
          cors,
        );
      }

      // ---------- 板式 ----------
      if (type === 'theme') {
        if (!/^[a-z0-9-]+$/.test(rawFileName)) {
          return json({ error: '文件名只能包含小写字母、数字、连字符' }, 400, cors);
        }

        const themeId = rawFileName;
        const fileName = themeId + '.css';
        const themeImage = String(body.themeImage || '').trim();
        const themeCategory = String(body.themeCategory || '').trim();
        const themeDesc = String(body.themeDesc || '').trim();
        const themeTitle = String(body.themeTitle || '').trim();
        const themeSubtitle = String(body.themeSubtitle || '').trim();

        if (!themeImage) return json({ error: '缺少展示图片' }, 400, cors);
        if (!themeCategory) return json({ error: '缺少板式分类' }, 400, cors);
        if (!themeTitle) return json({ error: '缺少板式主标题' }, 400, cors);
        if (!themeSubtitle) return json({ error: '缺少板式副标题' }, 400, cors);

        const token = await getInstallationToken(env);
        const cssPath = DRAFTS_DIR + '/' + fileName;
        const htmlPath = cssPath + '.html';
        const showcasePath = DRAFTS_DIR + '/theme_' + themeId + '.html';

        if (await getFileMeta(token, cssPath)) {
          return json({ error: '同名板式已存在' }, 409, cors);
        }
        if (await getFileMeta(token, htmlPath)) {
          return json({ error: '同名预览页已存在' }, 409, cors);
        }
        // 展示页也要查。
        //
        // 之前漏了这一条：前两个文件都不存在、但 drafts/theme_<id>.html 已存在
        // （上次创建在第三步之前失败且回滚不彻底，或站长手放）时，会一路走到
        // 第三次 putFile 才因缺 sha 报 422，被识别成 ConflictError → 返回
        // 500「创建板式失败，已回滚」。语义上应当是 409「换个 id」。
        if (await getFileMeta(token, showcasePath)) {
          return json({ error: '同名板式展示页已存在' }, 409, cors);
        }
        const existingDraft = await env.DB.prepare('SELECT path FROM drafts WHERE path = ?')
          .bind(htmlPath)
          .first();
        if (existingDraft) {
          return json({ error: '同名板式已在索引中' }, 409, cors);
        }
        // 已发布的板式也要查。
        //
        // 板式发布后落在 css/<id>.css 与根目录 theme_<id>.html，不在 drafts 下，
        // 所以上面三条都查不到。不查的话，任意登录用户都能用同名的 id 建一份
        // 新板式，审核通过后 publishTheme 会**直接覆盖**线上那份 —— 普通页面有
        // 「目标目录已存在同名文件且内容不同」的保护，板式没有。
        if (await getFileMeta(token, 'css/' + fileName)) {
          return json({ error: '已有同名正式板式，请换一个名称' }, 409, cors);
        }
        if (await getFileMeta(token, 'theme_' + themeId + '.html')) {
          return json({ error: '已有同名正式板式展示页，请换一个名称' }, 409, cors);
        }

        const meta = { themeImage, themeCategory, themeDesc, themeTitle, themeSubtitle };

        // 三次文件写入 + 两次 D1 写入必须整体成功，否则回滚已写的文件。
        //
        // 原先这里是一串裸 await，中间没有任何 try/catch。第 2 或第 3 次
        // putFile 失败时（GitHub 限流、409、网络错误）：
        //   · 前面写成功的 CSS / 预览页已落库
        //   · D1 里没有 drafts 记录
        // 用户重试会被上面的 getFileMeta(cssPath) 拦成 409「同名板式已存在」，
        // 但草稿列表里根本看不到它 —— 用户无法自愈，只能站长手删 GitHub 文件。
        //
        // 现在记录每一步"写成功了什么"，失败时反向删除。
        const written = [];
        try {
          await putFile(
            token,
            cssPath,
            buildThemeCss(themeId, meta),
            'Add theme css: ' + fileName + ' (by ' + user.username + ')',
          );
          written.push(cssPath);

          await putFile(
            token,
            htmlPath,
            buildThemePreviewHtml(themeId, meta),
            'Add theme preview: ' + fileName + '.html (by ' + user.username + ')',
          );
          written.push(htmlPath);

          await putFile(
            token,
            showcasePath,
            buildThemeShowcaseHtml(themeId, meta),
            'Add theme showcase: theme_' + themeId + '.html (by ' + user.username + ')',
          );
          written.push(showcasePath);
        } catch (e) {
          // 反向删除已写入的文件。删除本身失败只能记日志——原始错误更重要，
          // 且这些文件在下次重试时会以"已存在"的形式暴露。
          for (let i = written.length - 1; i >= 0; i--) {
            try {
              const m = await getFileMeta(token, written[i]);
              if (m) {
                await deleteFile(token, written[i], 'Rollback theme create: ' + written[i], m.sha);
              }
            } catch (e2) {
              console.error('[drafts] 回滚板式文件失败:', written[i], e2 && e2.message);
            }
          }
          return json({ error: '创建板式失败，已回滚：' + safeErrorText(e) }, 500, cors);
        }

        const now = formatDate(new Date());

        // 预览页为临时物，不挂标签
        const entry = {
          id: 'draft-' + themeId,
          path: htmlPath,
          title: themeTitle,
          tags: [],
          date: now,
          status: 'revision',
          author: user.username,
          authorId: user.id,
        };

        // 展示页为正式草稿，挂标签
        const showcaseEntry = {
          id: 'draft-theme-showcase-' + themeId,
          path: showcasePath,
          title: themeTitle + '（板式展示）',
          tags: ['功能', '板式'],
          date: now,
          status: 'revision',
          author: user.username,
          authorId: user.id,
        };

        // 两次 D1 写入也要与文件写入同生共死。
        //
        // 只回滚文件写入是不够的：若 upsertDraft 抛错，三个 GitHub 文件已经
        // 存在、D1 里没有相应记录，用户重试依然会被"同名板式已存在"挡住，
        // 与上面描述的死局完全一样。所以第二次 upsertDraft 失败时，不但要
        // 删文件，还要把第一条已写入的 drafts 记录撤掉。
        try {
          await upsertDraft(env, entry);
          await upsertDraft(env, showcaseEntry);
        } catch (e) {
          // 先撤 D1（幂等：deleteDraft 删不存在的行不报错）
          for (const p of [htmlPath, showcasePath]) {
            try {
              await deleteDraft(env, p);
            } catch (e2) {
              console.error('[drafts] 回滚板式索引失败:', p, e2 && e2.message);
            }
          }
          // 再删已写入的文件
          for (let i = written.length - 1; i >= 0; i--) {
            try {
              const m = await getFileMeta(token, written[i]);
              if (m) {
                await deleteFile(token, written[i], 'Rollback theme create: ' + written[i], m.sha);
              }
            } catch (e2) {
              console.error('[drafts] 回滚板式文件失败:', written[i], e2 && e2.message);
            }
          }
          return json({ error: '创建板式失败，已回滚：' + safeErrorText(e) }, 500, cors);
        }

        scheduleDraftsMirror(token, env, context);

        return json(
          {
            success: true,
            entry: entry,
            showcaseEntry: showcaseEntry,
            cssPath: cssPath,
            previewPath: htmlPath,
            showcasePath: showcasePath,
          },
          200,
          cors,
        );
      }

      // ---------- 页面 ----------
      // 后缀已在上面统一拦掉（用户不能写点），这里只校验名字本身。
      if (rawFileName.includes('_')) {
        return json({ error: '文件名不能包含下划线 _' }, 400, cors);
      }
      if (!/^[a-z0-9-]+$/.test(rawFileName)) {
        return json({ error: '文件名不合法' }, 400, cors);
      }

      // 标题必填。空标题会退化成用文件名当标题，列表与搜索里都是英文 slug，
      // 读者看不出这是什么页面。
      const title = String(body.title || '').trim();
      if (!title) return json({ error: '请填写标题' }, 400, cors);

      // 标签校验。
      //
      // 之前这里完全不校验，任何字符串都能进 drafts.tags，发布时直接
      // 写进 pages.tags —— 等于绕开了 /api/page/tags 那套审核与保留字保护。
      // 这里按与 page/tags.js 相同的口径把关。
      const tagErr = validateTags(rawTags);
      if (tagErr) return json({ error: tagErr }, 400, cors);
      const tags = rawTags.map(function (t) {
        return String(t).trim();
      });

      // 目标站。仅站长可指定子站，普通用户固定为 main。
      const targetSite = String(body.target || 'main').trim();
      if (VALID_TARGETS.indexOf(targetSite) === -1) {
        return json({ error: '目标站不合法' }, 400, cors);
      }
      if (targetSite !== 'main' && !user.is_owner) {
        return json({ error: '只有站长可以指定子站' }, 403, cors);
      }

      // 后缀由系统加，用户只给名字。
      const finalName = rawFileName + '.html';

      // -part 迭代页防伪造：验证主页面存在且原作者是当前用户
      const partMatch = finalName.match(/^(.+)-part(\d+)\.html?$/i);
      if (partMatch) {
        const baseName = partMatch[1];
        const originalPath = '/' + baseName + '.html';
        const originalPage = await getPage(env, originalPath);
        if (!originalPage) {
          return json({ error: '创建迭代页前，必须先发布主页面：' + baseName }, 403, cors);
        }
        if (originalPage.authorId !== user.id) {
          return json({ error: '迭代页只能由原页面作者创建' }, 403, cors);
        }
      }

      const draftPath = DRAFTS_DIR + '/' + finalName;
      const baseName = finalName.replace(/\.(md|html?)$/i, '');
      // title 已在页面分支开头必填校验过，这里直接复用。

      // 板式名称仅允许小写字母、数字、连字符；空串表示默认板式
      let theme = String(body.theme || '')
        .trim()
        .toLowerCase();
      if (theme && !/^[a-z0-9-]+$/.test(theme)) {
        return json({ error: '板式名称不合法' }, 400, cors);
      }
      if (theme === 'dark' || theme === 'light') theme = '';

      const token = await getInstallationToken(env);

      if (await getFileMeta(token, draftPath)) {
        return json({ error: '同名草稿已存在' }, 409, cors);
      }
      const existingDraft = await env.DB.prepare('SELECT path FROM drafts WHERE path = ?')
        .bind(draftPath)
        .first();
      if (existingDraft) {
        return json({ error: '同名草稿已在索引中' }, 409, cors);
      }

      const htmlContent = buildDraftHtml(title || baseName, theme, user.username);

      await putFile(
        token,
        draftPath,
        htmlContent,
        'Add draft: ' + finalName + ' (by ' + user.username + ')',
      );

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
        target: targetSite,
      };

      // D1 写入失败要把刚写的文件删掉。
      //
      // 原先这里是裸 `await upsertDraft(...)`：文件已进 GitHub、D1 没记录，
      // 于是草稿列表看不到它；用户重试被上面第 663 行的 409 拦下；
      // 而非站长连打开都被拒（content.js 只允许站长读未索引草稿）——
      // **用户完全无法自愈，只能找站长手删 GitHub 文件**。
      //
      // 板式分支早就做了这套回滚，页面分支一直漏着。
      try {
        await upsertDraft(env, entry);
      } catch (e) {
        try {
          const meta = await getFileMeta(token, draftPath);
          if (meta) {
            await deleteFile(
              token,
              draftPath,
              'Rollback draft: ' + finalName + ' (D1 write failed)',
              meta.sha,
            );
          }
        } catch (e2) {
          // 回滚失败只能留日志：文件留在仓库里但至少 D1 干净，
          // 下次同名创建会被 409 挡住，站长可按日志手删。
          console.error('[drafts] 回滚草稿文件失败:', draftPath, e2 && e2.message);
        }
        throw e;
      }

      scheduleDraftsMirror(token, env, context);

      return json({ success: true, entry: entry }, 200, cors);
    }

    return json({ error: 'Method not allowed' }, 405, cors);
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
