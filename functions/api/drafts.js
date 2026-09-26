// ==============================================================
// functions/api/drafts.js
// GET  /api/drafts              列出所有草稿（D1）
// POST /api/drafts              创建草稿（D1 + GitHub 文件）
//
//  数据源已切换到 D1：
//    · GET 从 D1 读
//    · POST 写 D1 + 异步镜像回 drafts.json
//    · 草稿 HTML 文件仍写 GitHub drafts/ 目录（内容存储不动）
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileMeta, putFile
} from '../_lib/github.js';
import {
  listDrafts, upsertDraft, scheduleDraftsMirror
} from '../_lib/drafts.js';

const DRAFTS_DIR = 'drafts';

// ============================================================
//  把标题里的 =) =( =| =∫ 转成脸图案的 HTML
//  只在 <h3-title> 里用 —— <title> 标签里不能放 HTML
// ============================================================
function renderFaceInTitle(escapedTitle) {
  return escapedTitle.replace(/=(\)|\(|\||∫)/g, function (m, sym) {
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

// ============================================================
// 草稿 HTML 模板
// ============================================================
function buildDraftHtml(title) {
  const plainTitle = String(title || '').replace(/<[^>]*>/g, '');
  const titleEsc = plainTitle.replace(/[&<>"']/g, function(c) {
    return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c];
  });

  const S = '<' + 'script';
  const E = '<' + '/' + 'script' + '>';

  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN" data-theme="dark">',
    '<head>',
    '  <meta charset="UTF-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">',
    '  <title>' + titleEsc + " · Face's World维基</title>",
    '  <meta name="description" content="Face\'s World维基 - ' + titleEsc + '">',
    '  ' + S + ' src="/theme-init.js">' + E,
    '  <link rel="stylesheet" href="/common.css">',
    '  <!-- STYLE_START -->',
    '  <!-- STYLE_END -->',
    '</head>',
    '<body>',
    '',
    '  <aside class="left-sidebar" id="leftSidebar"></aside>',
    '',
    '  <button class="sidebar-toggle" id="sidebarToggle" aria-label="切换侧栏">',
    '    <span class="hamburger-box">',
    '      <span class="hamburger-line"></span>',
    '      <span class="hamburger-line"></span>',
    '      <span class="hamburger-line"></span>',
    '    </span>',
    '  </button>',
    '',
    '  <div class="wiki-wrapper">',
    '    <header class="site-header"></header>',
    '',
    '    <div class="page-container">',
    '      <div class="region-content">',
    '        <div class="h3-title">' + renderFaceInTitle(titleEsc) + '</div>',
    '        <!-- EDIT_START -->',
    '        <!-- EDIT_END -->',
    '      </div>',
    '    </div>',
    '',
    '    <footer class="site-footer"></footer>',
    '  </div>',
    '',
    '  ' + S + ' src="/js/core.js">' + E,
    '  ' + S + ' src="/js/layout.js">' + E,
    '  ' + S + ' src="/js/content.js">' + E,
    '  ' + S + ' src="/js/account.js">' + E,
    '  ' + S + ' src="/js/page-actions.js">' + E,
    '</body>',
    '</html>',
    ''
  ].join('\n');
}

function formatDate(d) {
  const pad = function(n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
         ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

// ============================================================
// CORS 头（sandbox 同源，用不上但保留以防将来跨域调试）
// ============================================================
function corsHeaders(env) {
  return {
    'Access-Control-Allow-Origin': env.SANDBOX_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  };
}

// ============================================================
// 主入口
// ============================================================
export async function onRequest(context) {
  const { request, env } = context;
  const cors = corsHeaders(env);

  // 预检
  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: cors });
  }

  //  GET 不需要登录；POST 需要
  const user = await getUserFromRequest(request, env);
  if (request.method !== 'GET' && !user) {
    return json({ error: '请先登录' }, 401, cors);
  }

  try {
    // ---------- GET /api/drafts ----------
    if (request.method === 'GET') {
      const drafts = await listDrafts(env);
      return new Response(JSON.stringify(drafts), {
        headers: Object.assign({}, cors, {
          'Content-Type': 'application/json; charset=utf-8'
        })
      });
    }

    // ---------- POST /api/drafts ----------
    if (request.method === 'POST') {
      const body = await request.json();
      const fileName = (body.fileName || '').trim();
      const title    = (body.title || '').trim();
      const tags     = Array.isArray(body.tags) ? body.tags : [];

      // 服务端再校验一次文件名
      if (!fileName || !/^[a-z0-9-]+(\.[a-z0-9]+)?$/.test(fileName)) {
        return json({ error: '文件名不合法' }, 400, cors);
      }

      const finalName = /\.html?$/i.test(fileName) ? fileName : fileName + '.html';
      const draftPath = DRAFTS_DIR + '/' + finalName;
      const baseName  = finalName.replace(/\.html?$/i, '');

      const token = await getInstallationToken(env);

      // 检查草稿 HTML 文件是否已存在
      const existingFile = await getFileMeta(token, draftPath);
      if (existingFile) {
        return json({ error: '同名草稿已存在' }, 409, cors);
      }

      // 检查 D1 里是否已有同名记录
      const existingDraft = await env.DB.prepare(
        'SELECT path FROM drafts WHERE path = ?'
      ).bind(draftPath).first();
      if (existingDraft) {
        return json({ error: '同名草稿已在索引中' }, 409, cors);
      }

      // 写草稿 HTML 到 GitHub
      const htmlContent = buildDraftHtml(title || baseName);
      await putFile(
        token,
        draftPath,
        htmlContent,
        'Add draft: ' + finalName + ' (by ' + user.username + ')'
      );

      // 写 D1
      const now = formatDate(new Date());
      const entry = {
        id: 'draft-' + baseName,
        path: draftPath,
        title: title || baseName,
        tags: tags,
        date: now,
        status: 'revision',
        author: user.username,
        authorId: user.id
      };

      await upsertDraft(env, entry);

      // 异步镜像
      scheduleDraftsMirror(token, env, context);

      return json({ success: true, entry: entry }, 200, cors);
    }

    return json({ error: 'Method not allowed' }, 405, cors);

  } catch (err) {
    return json({ error: err.message || String(err) }, 500, cors);
  }
}