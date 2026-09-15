// ==============================================================
// functions/users/[username].js
// 用户主页：/users/{username}
// 左侧三栏：个人简介 / 创建的页面 / 设置（仅自己可见）
// 站长看别人页面时多一个"管理"栏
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

function recordBelongsToUser(record, user) {
  if (!record) return false;
  if (record.authorId != null && record.authorId === user.id) return true;
  if (typeof record.author === 'string' && record.author === user.username) return true;
  return false;
}

// ---------- 角色标签 ----------
function roleTag(user) {
  if (user.is_owner) return '<span class="role-tag owner">站长</span>';
  if (user.former_owner) return '<span class="role-tag former-owner">旧站长</span>';
  if (user.is_admin) return '<span class="role-tag admin">管理员</span>';
  return '';
}

// ---------- 页面 HTML ----------
function renderUserPage(user, published, drafts, viewer, isSelf, isOwnerViewing) {
  var initial = (user.username || '?').charAt(0).toUpperCase();
  var color = avatarColor(user.username);
  var totalCount = published.length + drafts.length;
  var created = user.created_at ? user.created_at.slice(0, 10) : '';

  // 头像：有图片用图片，否则用首字母色块
  var avatarHtml;
  if (user.avatar_url) {
    avatarHtml = '<img class="user-avatar-big" src="' + esc(user.avatar_url) + '" alt="' + esc(user.username) + '">';
  } else {
    avatarHtml = '<div class="user-avatar-big" style="background:' + color + '">' + esc(initial) + '</div>';
  }

  // 已上线页面
  var publishedItems = published.map(function(p) {
    var path = String(p.path || '').replace(/^\//, '');
    var title = stripHtml(p.title || p.path);
    var date = p.date || '';
    return '<li class="user-page-item">' +
      '<a href="/' + esc(path) + '">' + esc(title) + '</a>' +
      '<span class="user-page-meta">' +
        '<span class="sb-badge ready">已上线</span>' +
        (date ? ' · ' + esc(date) : '') +
      '</span>' +
    '</li>';
  }).join('');

  // 草稿
  var draftItems = drafts.map(function(d) {
    var path = String(d.path || '').replace(/^\//, '');
    var title = stripHtml(d.title || d.path);
    var date = d.date || '';
    var status = d.status || 'pending';
    var statusLabel = { pending: '待审', revision: '修改中', ready: '可上线' }[status] || status;
    return '<li class="user-page-item">' +
      '<a href="/' + esc(path) + '" target="_blank" rel="noopener">' + esc(title) + '</a>' +
      '<span class="user-page-meta">' +
        '<span class="sb-badge ' + esc(status) + '">' + esc(statusLabel) + '</span>' +
        (date ? ' · ' + esc(date) : '') +
      '</span>' +
    '</li>';
  }).join('');

  var allItems = publishedItems + draftItems;
  if (!allItems) {
    allItems = '<li class="user-page-empty">TA 还没有创建任何页面</li>';
  }

  // 左侧栏：管理 tab 只在站长看别人页面时出现
  var adminTabHtml = '';
  var adminPaneHtml = '';
  if (isOwnerViewing && !isSelf) {
    adminTabHtml = '<li class="user-tab" data-tab="admin">管理</li>';
    adminPaneHtml =
      '<div class="user-pane" data-pane="admin" hidden>' +
        '<div class="user-pane-title">管理</div>' +
        '<div class="user-admin-actions">' +
          '<button type="button" class="user-admin-btn" id="uaSetAdmin">设为管理员</button>' +
          '<button type="button" class="user-admin-btn" id="uaRemoveAdmin">取消管理员</button>' +
          '<button type="button" class="user-admin-btn danger" id="uaTransferOwner">接替站长身份</button>' +
        '</div>' +
      '</div>';
  }

  // 设置 tab 仅自己可见
  var settingsTabHtml = '';
  var settingsPaneHtml = '';
  if (isSelf) {
    settingsTabHtml = '<li class="user-tab" data-tab="settings">设置</li>';
    settingsPaneHtml =
      '<div class="user-pane" data-pane="settings" hidden>' +
        '<div class="user-pane-title">设置</div>' +
        '<div class="user-settings-actions">' +
          '<button type="button" class="user-setting-btn" id="usEditAvatar">更改头像</button>' +
          '<button type="button" class="user-setting-btn" id="usEditBio">更改个人简介</button>' +
          '<button type="button" class="user-setting-btn" id="usLogout">退出登录</button>' +
          '<button type="button" class="user-setting-btn danger" id="usDeleteAccount">注销账号</button>' +
        '</div>' +
      '</div>';
  }

  return '<!DOCTYPE html>\n' +
'<html lang="zh-CN" data-theme="dark">\n' +
'<head>\n' +
'  <meta charset="UTF-8">\n' +
'  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">\n' +
'  <title>' + esc(user.username) + ' · Face\'s World维基</title>\n' +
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
'        <div class="user-header-block">\n' +
'          ' + avatarHtml + '\n' +
'          <div class="user-header-info">\n' +
'            <div class="user-header-name">' + esc(user.username) + roleTag(user) + '</div>\n' +
'            <div class="user-header-id">ID: ' + user.id + '</div>\n' +
'            <div class="user-header-meta">' + (created ? '加入于 ' + esc(created) + ' · ' : '') + '共创建 ' + totalCount + ' 个页面</div>\n' +
'          </div>\n' +
'        </div>\n' +
'        <div class="user-layout">\n' +
'          <aside class="user-nav">\n' +
'            <ul class="user-tab-list">\n' +
'              <li class="user-tab active" data-tab="bio">个人简介</li>\n' +
'              <li class="user-tab" data-tab="pages">创建的页面</li>\n' +
              settingsTabHtml + '\n' +
              adminTabHtml + '\n' +
'            </ul>\n' +
'          </aside>\n' +
'          <section class="user-content">\n' +
'            <div class="user-pane active" data-pane="bio">\n' +
'              <div class="user-pane-title">个人简介</div>\n' +
'              <div class="user-bio">' + esc(user.bio || '啥也木有') + '</div>\n' +
'            </div>\n' +
'            <div class="user-pane" data-pane="pages" hidden>\n' +
'              <div class="user-pane-title">创建的页面</div>\n' +
'              <ul class="user-page-list">' + allItems + '</ul>\n' +
'            </div>\n' +
              settingsPaneHtml + '\n' +
              adminPaneHtml + '\n' +
'          </section>\n' +
'        </div>\n' +
'      </div>\n' +
'    </div>\n' +
'    <footer class="site-footer"></footer>\n' +
'  </div>\n' +
'  <script src="/common.js"></script>\n' +
'  <script>\n' +
'    (function(){\n' +
'      var tabs = document.querySelectorAll(".user-tab");\n' +
'      var panes = document.querySelectorAll(".user-pane");\n' +
'      tabs.forEach(function(tab){\n' +
'        tab.addEventListener("click", function(){\n' +
'          var key = this.getAttribute("data-tab");\n' +
'          tabs.forEach(function(t){ t.classList.remove("active"); });\n' +
'          this.classList.add("active");\n' +
'          panes.forEach(function(p){\n' +
'            if (p.getAttribute("data-pane") === key) {\n' +
'              p.hidden = false;\n' +
'              p.classList.add("active");\n' +
'            } else {\n' +
'              p.hidden = true;\n' +
'              p.classList.remove("active");\n' +
'            }\n' +
'          });\n' +
'        });\n' +
'      });\n' +
'    })();\n' +
'  </script>\n' +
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
'    <span class="hamburger-box"><span class="hamburger-line"></span><span class="hamburger-line"></span><span class="hamburger-line"></span></span>\n' +
'  </button>\n' +
'  <div class="wiki-wrapper">\n' +
'    <header class="site-header"></header>\n' +
'    <div class="page-container"><div class="region-content">\n' +
'      <div class="h3-title">用户不存在</div>\n' +
'      <p>未找到用户 <strong>' + esc(username) + '</strong>。</p>\n' +
'    </div></div>\n' +
'    <footer class="site-footer"></footer>\n' +
'  </div>\n' +
'  <script src="/common.js"></script>\n' +
'</body>\n' +
'</html>';
}

// ---------- 主入口 ----------
export async function onRequestGet(context) {
  const { params, env, request } = context;
  const username = (params.username || '').trim();

  if (!username) {
    return new Response(renderNotFound(''), {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    });
  }

  try {
    const user = await env.DB.prepare(
      'SELECT id, username, bio, avatar_url, is_admin, is_owner, former_owner, created_at FROM users WHERE username = ?'
    ).bind(username).first();

    if (!user) {
      return new Response(renderNotFound(username), {
        status: 404,
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }

    const viewer = await getUserFromRequest(request, env);
    const isSelf = !!(viewer && viewer.id === user.id);

    // 查看者是否站长
    var isOwnerViewing = false;
    if (viewer) {
      var viewerRow = await env.DB.prepare(
        'SELECT is_owner FROM users WHERE id = ?'
      ).bind(viewer.id).first();
      isOwnerViewing = !!(viewerRow && viewerRow.is_owner);
    }

    let drafts = [];
    let published = [];

    try {
      const token = await getInstallationToken(env);

      const rawPages = await getFileRaw(token, PAGES_FILE);
      if (rawPages) {
        const all = JSON.parse(rawPages);
        if (Array.isArray(all)) {
          published = all.filter(function(p) { return recordBelongsToUser(p, user); });
          published.sort(function(a, b) {
            return (b.date || '').localeCompare(a.date || '');
          });
        }
      }

      const rawDrafts = await getFileRaw(token, DRAFTS_FILE);
      if (rawDrafts) {
        const all = JSON.parse(rawDrafts);
        if (Array.isArray(all)) {
          drafts = all.filter(function(d) { return recordBelongsToUser(d, user); });
          drafts.sort(function(a, b) {
            return (b.date || '').localeCompare(a.date || '');
          });
        }
      }
    } catch (e) {
      // 读取失败不影响用户信息
    }

    return new Response(
      renderUserPage(user, published, drafts, viewer, isSelf, isOwnerViewing),
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );

  } catch (err) {
    return new Response(
      '<pre>Error: ' + esc(err.message || String(err)) + '</pre>',
      { status: 500, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
}