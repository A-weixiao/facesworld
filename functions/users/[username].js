// ==============================================================
// functions/users/[username].js
// 用户主页：/users/{username}
// 左侧三栏：个人简介 / 创建的页面 / 设置（仅自己可见）
// 站长看别人页面时多一个"管理"栏
// ==============================================================

import { getUserFromRequest } from '../_lib/auth.js';
import { getInstallationToken } from '../_lib/github.js';
import { listDraftsByAuthor } from '../_lib/drafts.js';
import { listPagesByAuthor } from '../_lib/pages.js';
import { esc, stripHtml } from '../_lib/util.js';
import { formatBeijingDay } from '../_lib/datetime.js';

// ---------- 工具 ----------

function avatarColor(username) {
  var hue = 0;
  for (var i = 0; i < username.length; i++) {
    hue = (hue * 31 + username.charCodeAt(i)) % 360;
  }
  return 'hsl(' + hue + ',55%,38%)';
}

function recordBelongsToUser(record, user) {
  if (!record) return false;
  //  只认 authorId；用户名可被重新注册
  return record.authorId != null && record.authorId === user.id;
}

// ---------- 角色标签 ----------
function roleTag(user) {
  if (user.is_owner) return '<span class="role-tag owner">站长</span>';
  if (user.former_owner) return '<span class="role-tag former-owner">旧站长</span>';
  if (user.is_admin) return '<span class="role-tag admin">管理员</span>';
  return '';
}

// ---------- 页面 HTML ----------

// 渲染个人简介：如果已经是 HTML 就直接用，否则包一层 <p>
//  这个白名单必须与 functions/api/update-profile.js 里的
//   ALLOWED_BIO_TAGS 保持完全一致。
//   服务端职责：白名单标签原样保留 + 其余全部 HTML 转义。
//   前端职责：只判断"含白名单标签"或"纯文本"，不再做任何转义/解码。
var BIO_TAG_RE = /<\/?(p|br|b|i|u|s|strong|em)(\s|\/|>)/i;
var BIO_BAD_TAG_RE = /<(?!\/?(p|br|b|i|u|s|strong|em)(\s*\/?>|$))/i;

function renderBio(bio) {
  var b = String(bio || '').trim();
  if (!b) return '<p>啥也木有</p>';

  // 含非白名单标签 → 整体转义（防御性，服务端已过滤，这里兜底）
  if (BIO_BAD_TAG_RE.test(b)) {
    b = b.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  } else if (BIO_TAG_RE.test(b)) {
    // 只含白名单标签 → 原样返回
    return b;
  }

  // 纯文本：按行分段
  var lines = b.split(/\r?\n/);
  var out = [];
  for (var i = 0; i < lines.length; i++) {
    if (lines[i].trim() === '') continue;
    out.push('<p>' + lines[i] + '</p>');
  }
  return out.join('');
}

function renderUserPage(user, published, drafts, viewer, isSelf, isOwnerViewing, isAdminViewing) {
  var initial = (user.username || '?').charAt(0).toUpperCase();
  var color = avatarColor(user.username);
  var totalCount = published.length + drafts.length;
  var created = user.created_at ? formatBeijingDay(user.created_at) : '';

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

  // 左侧栏：管理 tab —— 站长或管理员查看别人时出现
  var adminTabHtml = '';
  var adminPaneHtml = '';
  if ((isOwnerViewing || isAdminViewing) && !isSelf) {
    var now = Date.now();
    var targetMuted  = (Number(user.mute_until) || 0) > now;
    var targetBanned = (Number(user.ban_until)  || 0) > now;

    var btns = '';

    // 1. 禁言
    btns += '<button type="button" class="user-admin-btn" id="uaToggleMute"' +
      ' data-mode="' + (targetMuted ? 'unmute' : 'mute') + '">' +
      (targetMuted ? '解除禁言' : '禁言') +
    '</button>';

    // 2. 封禁
    btns += '<button type="button" class="user-admin-btn" id="uaToggleBan"' +
      ' data-mode="' + (targetBanned ? 'unban' : 'ban') + '">' +
      (targetBanned ? '解除封禁' : '封禁') +
    '</button>';

    // 3. 设为/取消管理员（仅站长）
    if (isOwnerViewing) {
      btns += '<button type="button" class="user-admin-btn" id="uaToggleAdmin">' +
        (user.is_admin ? '取消管理员' : '设为管理员') +
      '</button>';
    }

    // 4. 信任此用户 / 取消信任（仅站长）
    if (isOwnerViewing) {
      btns += '<button type="button" class="user-admin-btn" id="uaToggleTrust">' +
        (user.trusted ? '不再信任此用户' : '信任此用户') +
      '</button>';
    }

    // 5. 接替站长身份（仅站长）
    if (isOwnerViewing) {
      btns += '<button type="button" class="user-admin-btn danger" id="uaTransferOwner">接替站长身份</button>';
    }

    adminTabHtml = '<li class="user-tab" data-tab="admin">管理</li>';
    adminPaneHtml =
      '<div class="user-pane" data-pane="admin" hidden>' +
        '<div class="user-pane-title">管理</div>' +
        '<div class="user-admin-actions">' + btns + '</div>' +
      '</div>';
  }

  //  消息 tab —— 仅本人可见
  var messagesTabHtml = '';
  var messagesPaneHtml = '';
  if (isSelf) {
    messagesTabHtml =
      '<li class="user-tab" data-tab="messages" id="userMessagesTab">' +
        '消息<span class="user-tab-badge" id="userMessagesBadge" hidden>0</span>' +
      '</li>';
    messagesPaneHtml =
      '<div class="user-pane" data-pane="messages" hidden>' +
        '<div class="user-pane-title">消息</div>' +
        '<div class="user-messages" id="userMessagesList">' +
          '<div class="user-messages-loading">正在加载…</div>' +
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

        // ---------- 基础设置 ----------
        '<div class="settings-section">' +
          '<div class="settings-section-title">基础设置</div>' +
          '<div class="user-settings-actions">' +
            '<button type="button" class="user-setting-btn" id="usChangeUsername">更改用户名</button>' +
            '<button type="button" class="user-setting-btn" id="usChangePassword">更改密码</button>' +
            '<button type="button" class="user-setting-btn" id="usEditAvatar">上传头像</button>' +
            '<button type="button" class="user-setting-btn" id="usEditBio">修改个人简介</button>' +
            '<div class="bio-editor" id="bioEditor" hidden>' +
              '<div class="bio-editor-simple" id="bioSimple">' +
                '<textarea id="bioTextarea" placeholder="在此输入个人简介，换行会自动分段"></textarea>' +
              '</div>' +
              '<div class="bio-editor-advanced" id="bioAdvanced" hidden>' +
                '<label class="bio-editor-label">CSS</label>' +
                '<textarea id="bioCss" placeholder=".user-bio { color: ... }"></textarea>' +
                '<label class="bio-editor-label">HTML</label>' +
                '<textarea id="bioHtml" placeholder="&lt;p&gt;正文&lt;/p&gt;"></textarea>' +
              '</div>' +
              '<div class="bio-editor-actions">' +
                '<button type="button" class="bio-editor-btn" id="bioAdvancedToggle">高级设置</button>' +
                '<div class="bio-editor-actions-right">' +
                  '<button type="button" class="bio-editor-btn" id="bioCancel">取消</button>' +
                  '<button type="button" class="bio-editor-btn primary" id="bioSave">保存</button>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +

        // ---------- 创作者设置 ----------
        '<div class="settings-section">' +
          '<div class="settings-section-title">创作者设置</div>' +
          '<div class="settings-row">' +
            '<label class="settings-row-label" for="usTabSize">Tab 键缩进</label>' +
            '<select class="settings-select" id="usTabSize">' +
              '<option value="1">1</option>' +
              '<option value="2">2</option>' +
              '<option value="3">3</option>' +
              '<option value="4">4</option>' +
              '<option value="5">5</option>' +
              '<option value="6">6</option>' +
              '<option value="8">8</option>' +
              '<option value="10">10</option>' +
              '<option value="12">12</option>' +
            '</select>' +
          '</div>' +
        '</div>' +

        (user.is_owner
          ? '<div class="settings-section">' +
              '<div class="settings-section-title">特殊选项</div>' +
              '<div class="user-settings-actions">' +
                '<button type="button" class="user-setting-btn" id="usRebuildBacklinks">重建反链</button>' +
              '</div>' +
            '</div>'
          : '') +

        // ---------- 危险设置 ----------
        '<div class="settings-section settings-section-danger">' +
          '<div class="settings-section-title">危险设置</div>' +
          '<div class="user-settings-actions">' +
            '<button type="button" class="user-setting-btn" id="usLogout">退出登录</button>' +
            '<button type="button" class="user-setting-btn danger" id="usDeleteAccount">注销账号</button>' +
          '</div>' +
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
              messagesTabHtml + '\n' +
              settingsTabHtml + '\n' +
              adminTabHtml + '\n' +
'            </ul>\n' +
'          </aside>\n' +
'          <section class="user-content">\n' +
'            <div class="user-pane active" data-pane="bio">\n' +
'              <div class="user-pane-title">个人简介</div>\n' +
'              ' + (user.bio_css ? '<style>' + user.bio_css + '</style>' : '') + '\n' +
'              <div class="user-bio">' + renderBio(user.bio) + '</div>\n' +
'            </div>\n' +
'            <div class="user-pane" data-pane="pages" hidden>\n' +
'              <div class="user-pane-title">创建的页面</div>\n' +
'              <ul class="user-page-list">' + allItems + '</ul>\n' +
'            </div>\n' +
              messagesPaneHtml + '\n' +
              settingsPaneHtml + '\n' +
              adminPaneHtml + '\n' +
'          </section>\n' +
'        </div>\n' +
'      </div>\n' +
'    </div>\n' +
'    <footer class="site-footer"></footer>\n' +
'  </div>\n' +
'  <script src="/js/core.js"></script>\n' +
'  <script src="/js/layout.js"></script>\n' +
'  <script src="/js/content.js"></script>\n' +
'  <script src="/js/account.js"></script>\n' +
'  <script src="/js/page-actions.js"></script>\n' +
'  <script>window.fw = window.fw || {}; window.fw.userPageData = ' +
    JSON.stringify({
      username: user.username,
      userId: user.id,
      isSelf: isSelf,
      isOwnerViewing: isOwnerViewing,
      isAdminViewing: isAdminViewing,
      bio: user.bio || '',
      bio_css: user.bio_css || '',
      tabSize: user.tab_size || 2
    }).replace(/</g, '\\u003c') +
  ';</script>\n' +
'  <script src="/user-page.js"></script>\n' +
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
'  <script src="/js/core.js"></script>\n' +
'  <script src="/js/layout.js"></script>\n' +
'  <script src="/js/content.js"></script>\n' +
'  <script src="/js/account.js"></script>\n' +
'  <script src="/js/page-actions.js"></script>\n' +
'</body>\n' +
'</html>';
}

// ---------- 主入口 ----------
export async function onRequestGet(context) {
  const { params, env, request } = context;
  const rawParam = (params.username || '').trim();

  if (!rawParam) {
    return new Response(renderNotFound(''), {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    });
  }

  //  纯数字 → 按用户 ID 查询
  //    用户名已禁止纯数字（validateUsername 有 /^\d+$/ 拦截），
  //    所以数字路径不会和任何用户名冲突。
  //    额外用 isSafeInteger 挡掉超长数字，避免 Number() 精度丢失后
  //    命中一个"看起来不相关"的 id。
  var numericId = null;
  if (/^\d+$/.test(rawParam)) {
    var n = Number(rawParam);
    if (Number.isSafeInteger(n) && n > 0) numericId = n;
  }

  try {
    var user;
    if (numericId !== null) {
      user = await env.DB.prepare(
        'SELECT id, username, bio, bio_css, avatar_url, is_admin, is_owner, former_owner, created_at, mute_until, ban_until, tab_size, trusted FROM users WHERE id = ?'
      ).bind(numericId).first();
    } else {
      user = await env.DB.prepare(
        'SELECT id, username, bio, bio_css, avatar_url, is_admin, is_owner, former_owner, created_at, mute_until, ban_until, tab_size, trusted FROM users WHERE username = ?'
      ).bind(rawParam).first();
    }

  if (!user) {
    return new Response(renderNotFound(rawParam), {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    });
  }

    const viewer = await getUserFromRequest(request, env);
    const isSelf = !!(viewer && viewer.id === user.id);

    // 查看者是否站长
    var isOwnerViewing = false;
    var isAdminViewing = false;
    if (viewer) {
      var viewerRow = await env.DB.prepare(
        'SELECT is_owner, is_admin FROM users WHERE id = ?'
      ).bind(viewer.id).first();
      isOwnerViewing = !!(viewerRow && viewerRow.is_owner);
      isAdminViewing = !!(viewerRow && (viewerRow.is_admin || viewerRow.is_owner));
    }

    let drafts = [];
    let published = [];

    try {
      // pages 从 D1 读
      try {
        published = await listPagesByAuthor(env, user.id);
      } catch (e) {
        console.warn('[user-page] 读 D1 pages 失败:', e.message);
        published = [];
      }

      // drafts 仍然读 JSON
      const token = await getInstallationToken(env);
      drafts = await listDraftsByAuthor(env, user.id);
    } catch (e) {
      // 读取失败不影响用户信息
    }

    return new Response(
      renderUserPage(user, published, drafts, viewer, isSelf, isOwnerViewing, isAdminViewing),
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );

  } catch (err) {
    return new Response(
      '<pre>Error: ' + esc(err.message || String(err)) + '</pre>',
      { status: 500, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
}