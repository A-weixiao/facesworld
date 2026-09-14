// ==============================================================
// functions/users/[username].js
// 用户主页：/users/{username}
// 匹配规则：authorId 优先，退回到精确字符串（大小写敏感）
// ==============================================================

import { getUserFromRequest } from '../_lib/auth.js';

const OWNER       = 'A-weixiao';
const REPO        = 'facesworld';
const BRANCH      = 'main';
const DRAFTS_FILE = 'drafts.json';
const PAGES_FILE  = 'pages.json';

// ---------- GitHub App 认证 ----------
async function createJwt(appId, privateKeyPem) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = { iat: now - 60, exp: now + 540, iss: appId };
  const enc = new TextEncoder();
  const headerB64 = base64url(enc.encode(JSON.stringify(header)));
  const payloadB64 = base64url(enc.encode(JSON.stringify(payload)));
  const data = headerB64 + '.' + payloadB64;
  const key = await importPrivateKey(privateKeyPem);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(data));
  return data + '.' + base64url(new Uint8Array(sig));
}

async function importPrivateKey(pem) {
  const cleaned = pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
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
  for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function getInstallationToken(env) {
  const jwt = await createJwt(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY);
  const instRes = await fetch('https://api.github.com/app/installations', {
    headers: {
      'Authorization': 'Bearer ' + jwt,
      'Accept': 'application/vnd.github.v3+json',
      'User-Agent': 'facesworld-userpage'
    }
  });
  if (!instRes.ok) throw new Error('获取 installations 失败：' + instRes.status);
  const installations = await instRes.json();
  if (!installations.length) throw new Error('GitHub App 未安装到任何仓库');
  const installationId = installations[0].id;

  const tokenRes = await fetch(
    'https://api.github.com/app/installations/' + installationId + '/access_tokens',
    {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + jwt,
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'facesworld-userpage'
      }
    }
  );
  if (!tokenRes.ok) throw new Error('获取 access token 失败：' + tokenRes.status);
  const tokenData = await tokenRes.json();
  return tokenData.token;
}

async function getFileRaw(token, path) {
  const res = await fetch(
    'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path + '?ref=' + BRANCH,
    {
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github.v3.raw',
        'User-Agent': 'facesworld-userpage'
      }
    }
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('读取 ' + path + ' 失败：' + res.status);
  return res.text();
}

// ---------- 工具 ----------
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c];
  });
}

function stripHtml(html) {
  return String(html || '').replace(/<[^>]*>/g, '');
}

function avatarColor(username) {
  var hue = 0;
  for (var i = 0; i < username.length; i++) {
    hue = (hue * 31 + username.charCodeAt(i)) % 360;
  }
  return 'hsl(' + hue + ',55%,38%)';
}

// ★ 匹配规则：
//   1) 优先用 authorId（数据库主键，唯一且不可伪造）
//   2) 老记录没有 authorId，退回到 author 精确字符串匹配（大小写敏感）
function recordBelongsToUser(record, user) {
  if (!record) return false;
  if (record.authorId != null && record.authorId === user.id) return true;
  if (typeof record.author === 'string' && record.author === user.username) return true;
  return false;
}

// ---------- 页面 HTML 模板 ----------
function renderUserPage(user, published, drafts) {
  var initial = (user.username || '?').charAt(0).toUpperCase();
  var color = avatarColor(user.username);
  var totalCount = published.length + drafts.length;

  var publishedItems = published.map(function(p) {
    var path = String(p.path || '').replace(/^\//, '');
    var title = stripHtml(p.title || p.path);
    var date = p.date || '';
    return '<li class="user-draft-item">' +
      '<a href="/' + esc(path) + '" target="_blank" rel="noopener">' + esc(title) + '</a>' +
      '<span class="user-draft-meta">' +
        '<span class="sb-badge ready">已上线</span>' +
        (date ? ' · ' + esc(date) : '') +
      '</span>' +
    '</li>';
  }).join('');

  var draftItems = drafts.map(function(d) {
    var path = String(d.path || '').replace(/^\//, '');
    var title = stripHtml(d.title || d.path);
    var date = d.date || '';
    var status = d.status || 'pending';
    var statusLabel = { pending: '待审', revision: '修改中', ready: '可上线' }[status] || status;
    return '<li class="user-draft-item">' +
      '<a href="/' + esc(path) + '" target="_blank" rel="noopener">' + esc(title) + '</a>' +
      '<span class="user-draft-meta">' +
        '<span class="sb-badge ' + esc(status) + '">' + esc(statusLabel) + '</span>' +
        (date ? ' · ' + esc(date) : '') +
      '</span>' +
    '</li>';
  }).join('');

  var allItems = publishedItems + draftItems;
  if (!allItems) {
    allItems = '<li class="user-draft-empty">TA 还没有创建任何页面</li>';
  }

  var created = user.created_at ? user.created_at.slice(0, 10) : '';

  return '<!DOCTYPE html>\n' +
'<html lang="zh-CN" data-theme="dark">\n' +
'<head>\n' +
'  <meta charset="UTF-8">\n' +
'  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">\n' +
'  <title>' + esc(user.username) + ' · Face\'s World维基</title>\n' +
'  <meta name="description" content="' + esc(user.username) + ' 的用户页面">\n' +
'  <script src="/theme-init.js"></script>\n' +
'  <link rel="stylesheet" href="/common.css">\n' +
'  <style>\n' +
'    .user-profile { display:flex; align-items:center; gap:18px; padding:20px; background:var(--bg-card); border:1px solid var(--border-light); border-radius:4px; margin-bottom:24px; }\n' +
'    .user-avatar-big { width:72px; height:72px; border-radius:50%; display:flex; align-items:center; justify-content:center; color:#fff; font-weight:bold; font-size:2rem; text-transform:uppercase; flex-shrink:0; }\n' +
'    .user-info-block { flex:1; min-width:0; }\n' +
'    .user-name-big { font-size:1.6rem; color:var(--text-primary); font-weight:bold; letter-spacing:2px; margin-bottom:6px; word-break:break-all; }\n' +
'    .user-meta-line { font-size:0.85rem; color:var(--text-muted); line-height:1.7; }\n' +
'    .user-draft-list { list-style:none; padding:0; margin:12px 0; display:flex; flex-direction:column; gap:8px; }\n' +
'    .user-draft-item { display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; padding:10px 14px; background:var(--bg-card); border:1px solid var(--border-light); border-radius:4px; transition:border-color 0.2s, background 0.2s; }\n' +
'    .user-draft-item:hover { border-color:var(--border-hover); background:var(--nav-hover-bg); }\n' +
'    .user-draft-item a { color:var(--text-link); text-decoration:none; font-size:0.95rem; flex:1; min-width:120px; word-break:break-word; }\n' +
'    .user-draft-item a:hover { color:var(--text-link-hover); }\n' +
'    .user-draft-meta { font-size:0.75rem; color:var(--text-muted); flex-shrink:0; display:flex; align-items:center; gap:6px; }\n' +
'    .user-draft-empty { text-align:center; padding:24px; color:var(--text-muted); font-style:italic; font-size:0.9rem; }\n' +
'    .sb-badge { display:inline-block; padding:1px 8px; border-radius:2px; font-size:0.7rem; letter-spacing:1px; }\n' +
'    .sb-badge.revision { background:rgba(224,80,80,0.15); color:#e05050; border:1px solid rgba(224,80,80,0.4); }\n' +
'    .sb-badge.pending  { background:rgba(240,160,48,0.15); color:#f0a030; border:1px solid rgba(240,160,48,0.4); }\n' +
'    .sb-badge.ready    { background:rgba(80,200,120,0.15); color:#50c878; border:1px solid rgba(80,200,120,0.4); }\n' +
'  </style>\n' +
'</head>\n' +
'<body>\n' +
'  <aside class="left-sidebar" id="leftSidebar"></aside>\n' +
'  <button class="sidebar-toggle" id="sidebarToggle" aria-label="切换侧栏">\n' +
'    <span class="hamburger-box">\n' +
'      <span class="hamburger-line"></span>\n' +
'      <span class="hamburger-line"></span>\n' +
'      <span class="hamburger-line"></span>\n' +
'    </span>\n' +
'  </button>\n' +
'  <div class="wiki-wrapper">\n' +
'    <header class="site-header"></header>\n' +
'    <div class="page-container">\n' +
'      <div class="region-content">\n' +
'        <div class="h3-title">用户页面</div>\n' +
'        <div class="user-profile">\n' +
'          <div class="user-avatar-big" style="background:' + color + '">' + esc(initial) + '</div>\n' +
'          <div class="user-info-block">\n' +
'            <div class="user-name-big">' + esc(user.username) + '</div>\n' +
'            <div class="user-meta-line">' +
              (created ? '加入于 ' + esc(created) + '<br>' : '') +
              '共创建 ' + totalCount + ' 个页面' +
'            </div>\n' +
'          </div>\n' +
'        </div>\n' +
'        <div class="h3-title">TA 创建的页面</div>\n' +
'        <ul class="user-draft-list">' + allItems + '</ul>\n' +
'      </div>\n' +
'    </div>\n' +
'    <footer class="site-footer"></footer>\n' +
'  </div>\n' +
'  <script src="/common.js"></script>\n' +
'</body>\n' +
'</html>';
}

function renderNotFound(username) {
  return '<!DOCTYPE html>\n' +
'<html lang="zh-CN" data-theme="dark">\n' +
'<head>\n' +
'  <meta charset="UTF-8">\n' +
'  <title>用户不存在 · Face\'s World维基</title>\n' +
'  <script src="/theme-init.js"></script>\n' +
'  <link rel="stylesheet" href="/common.css">\n' +
'</head>\n' +
'<body>\n' +
'  <aside class="left-sidebar" id="leftSidebar"></aside>\n' +
'  <button class="sidebar-toggle" id="sidebarToggle" aria-label="切换侧栏">\n' +
'    <span class="hamburger-box">\n' +
'      <span class="hamburger-line"></span>\n' +
'      <span class="hamburger-line"></span>\n' +
'      <span class="hamburger-line"></span>\n' +
'    </span>\n' +
'  </button>\n' +
'  <div class="wiki-wrapper">\n' +
'    <header class="site-header"></header>\n' +
'    <div class="page-container">\n' +
'      <div class="region-content">\n' +
'        <div class="h3-title">用户不存在</div>\n' +
'        <p>未找到用户 <strong>' + esc(username) + '</strong>。</p>\n' +
'      </div>\n' +
'    </div>\n' +
'    <footer class="site-footer"></footer>\n' +
'  </div>\n' +
'  <script src="/common.js"></script>\n' +
'</body>\n' +
'</html>';
}

// ---------- 主入口 ----------
export async function onRequestGet(context) {
  const { params, env } = context;
  const username = (params.username || '').trim();

  if (!username) {
    return new Response(renderNotFound(''), {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    });
  }

  try {
    const user = await env.DB.prepare(
      'SELECT id, username, created_at FROM users WHERE username = ?'
    ).bind(username).first();

    if (!user) {
      return new Response(renderNotFound(username), {
        status: 404,
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }

    let drafts = [];
    let published = [];

    try {
      const token = await getInstallationToken(env);

      const rawPages = await getFileRaw(token, PAGES_FILE);
      if (rawPages) {
        const all = JSON.parse(rawPages);
        if (Array.isArray(all)) {
          published = all.filter(function(p) {
            return recordBelongsToUser(p, user);
          });
          published.sort(function(a, b) {
            return (b.date || '').localeCompare(a.date || '');
          });
        }
      }

      const rawDrafts = await getFileRaw(token, DRAFTS_FILE);
      if (rawDrafts) {
        const all = JSON.parse(rawDrafts);
        if (Array.isArray(all)) {
          drafts = all.filter(function(d) {
            return recordBelongsToUser(d, user);
          });
          drafts.sort(function(a, b) {
            return (b.date || '').localeCompare(a.date || '');
          });
        }
      }
    } catch (e) {
      // 读取失败不影响用户资料展示
    }

    return new Response(renderUserPage(user, published, drafts), {
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    });

  } catch (err) {
    return new Response(
      '<pre>Error: ' + esc(err.message || String(err)) + '</pre>',
      { status: 500, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
}