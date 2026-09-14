// ==============================================================
// functions/api/drafts.js
// Pages Function —— 草稿 API
// 路由：/api/drafts（GET 读取列表 / POST 创建草稿）
//
// 鉴权：基于 cookie session，未登录一律 401。
// 不再使用任何客户端密钥。
// ==============================================================

import { getUserFromRequest, json, formatJsonArray } from '../_lib/auth.js';

// ============================================================
// ★ 仓库配置 ★
// ============================================================
const OWNER       = 'A-weixiao';
const REPO        = 'facesworld';
const BRANCH      = 'main';
const DRAFTS_DIR  = 'drafts';
const DRAFTS_FILE = 'drafts.json';

// ============================================================
// GitHub App 认证
// ============================================================
async function createJwt(appId, privateKeyPem) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = { iat: now - 60, exp: now + 540, iss: appId };

  const enc = new TextEncoder();
  const headerB64 = base64url(enc.encode(JSON.stringify(header)));
  const payloadB64 = base64url(enc.encode(JSON.stringify(payload)));
  const data = headerB64 + '.' + payloadB64;

  const key = await importPrivateKey(privateKeyPem);
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    enc.encode(data)
  );
  return data + '.' + base64url(new Uint8Array(sig));
}

async function importPrivateKey(pem) {
  const cleaned = pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');

  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return crypto.subtle.importKey(
    'pkcs8',
    bytes.buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
}

function base64url(bytes) {
  let str = '';
  for (let i = 0; i < bytes.length; i++) {
    str += String.fromCharCode(bytes[i]);
  }
  return btoa(str)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function getInstallationToken(env) {
  const jwt = await createJwt(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY);

  const instRes = await fetch('https://api.github.com/app/installations', {
    headers: {
      'Authorization': 'Bearer ' + jwt,
      'Accept': 'application/vnd.github.v3+json',
      'User-Agent': 'facesworld-sandbox'
    }
  });
  if (!instRes.ok) {
    const text = await instRes.text();
    throw new Error('获取 installations 失败：' + instRes.status + ' ' + text);
  }
  const installations = await instRes.json();
  if (!installations.length) {
    throw new Error('GitHub App 未安装到任何仓库');
  }
  const installationId = installations[0].id;

  const tokenRes = await fetch(
    'https://api.github.com/app/installations/' + installationId + '/access_tokens',
    {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + jwt,
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'facesworld-sandbox'
      }
    }
  );
  if (!tokenRes.ok) {
    const text = await tokenRes.text();
    throw new Error('获取 access token 失败：' + tokenRes.status + ' ' + text);
  }
  const tokenData = await tokenRes.json();
  return tokenData.token;
}

// ============================================================
// GitHub Contents API
// ============================================================
async function getFileRaw(token, path) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path + '?ref=' + BRANCH,
    {
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github.v3.raw',
        'User-Agent': 'facesworld-sandbox'
      }
    }
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('读取 ' + path + ' 失败：' + res.status);
  return res.text();
}

async function getFileMeta(token, path) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path + '?ref=' + BRANCH,
    {
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'facesworld-sandbox'
      }
    }
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('读取 ' + path + ' 元数据失败：' + res.status);
  return res.json();
}

async function putFile(token, path, content, message, sha) {
  const body = {
    message: message,
    content: b64EncodeUnicode(content),
    branch: BRANCH
  };
  if (sha) body.sha = sha;

  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path,
    {
      method: 'PUT',
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
        'User-Agent': 'facesworld-sandbox'
      },
      body: JSON.stringify(body)
    }
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error('写入 ' + path + ' 失败：' + res.status + ' ' + text);
  }
  return res.json();
}

function b64EncodeUnicode(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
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
    '  ' + S + ' src="../theme-init.js">' + E,
    '  <link rel="stylesheet" href="../common.css">',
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
    '        <div class="h3-title">' + title + '</div>',
    '        <p>正文…</p>',
    '      </div>',
    '    </div>',
    '',
    '    <footer class="site-footer"></footer>',
    '  </div>',
    '',
    '  ' + S + ' src="../common.js">' + E,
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

  // ---- 鉴权：必须已登录 ----
  const user = await getUserFromRequest(request, env);
  if (!user) {
    return json({ error: '请先登录' }, 401, cors);
  }

  try {
    // ---------- GET /api/drafts ----------
    if (request.method === 'GET') {
      const token = await getInstallationToken(env);
      const content = await getFileRaw(token, DRAFTS_FILE);
      return new Response(content === null ? '[]' : content, {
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

      // 检查草稿文件是否已存在
      const existingFile = await getFileMeta(token, draftPath);
      if (existingFile) {
        return json({ error: '同名草稿已存在' }, 409, cors);
      }

      // 写草稿 HTML
      const htmlContent = buildDraftHtml(title || baseName);
      await putFile(
        token,
        draftPath,
        htmlContent,
        'Add draft: ' + finalName + ' (by ' + user.username + ')'
      );

      // 读现有 drafts.json
      const indexRaw = await getFileRaw(token, DRAFTS_FILE);
      let index = [];
      if (indexRaw) {
        try {
          const parsed = JSON.parse(indexRaw);
          if (Array.isArray(parsed)) index = parsed;
        } catch (e) {
          index = [];
        }
      }
      const indexMeta = await getFileMeta(token, DRAFTS_FILE);
      const indexSha = indexMeta ? indexMeta.sha : null;

      const now = formatDate(new Date());

      // ★ 作者从登录 session 拿，不信任前端 ★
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

      if (index.some(function(d) { return d.path === draftPath; })) {
        return json({ error: '同名草稿已在索引中' }, 409, cors);
      }
      index.push(entry);

      await putFile(
        token,
        DRAFTS_FILE,
        formatJsonArray(index),
        'Add draft entry: ' + baseName,
        indexSha
      );

      return json({ success: true, entry: entry }, 200, cors);
    }

    return json({ error: 'Method not allowed' }, 405, cors);

  } catch (err) {
    return json({ error: err.message || String(err) }, 500, cors);
  }
}