// 用户主页：/users/{username}
// 左侧三栏：个人简介 / 创建的页面 / 设置（仅自己可见）
// 站长看别人页面时多一个"管理"栏

import { getUserFromRequest } from '../_lib/auth.js';
import { listDraftsByAuthor } from '../_lib/drafts.js';
import { listPagesByAuthor } from '../_lib/pages.js';
import { esc, stripHtml, formatBeijingDay } from '../_lib/util.js';

function avatarColor(username) {
  let hue = 0;
  for (let i = 0; i < username.length; i++) {
    hue = (hue * 31 + username.charCodeAt(i)) % 360;
  }
  return 'hsl(' + hue + ',55%,38%)';
}

// 邮箱掩码：a***@example.com。服务端只回显掩码，完整地址不下发。
function maskEmail(email) {
  const e = String(email || '').trim();
  if (!e || e.indexOf('@') < 0) return '';
  const parts = e.split('@');
  const name = parts[0];
  const domain = parts[1];
  if (name.length <= 1) return '*@' + domain;
  return name[0] + '***@' + domain;
}

function roleTag(user) {
  if (user.is_owner) return '<span class="role-tag owner">站长</span>';
  if (user.former_owner) return '<span class="role-tag former-owner">旧站长</span>';
  if (user.is_admin) return '<span class="role-tag admin">管理员</span>';
  return '';
}

// 白名单必须与 functions/api/update-profile.js 的 ALLOWED_BIO_TAGS 完全一致
// 服务端职责：白名单标签原样保留 + 其余全部 HTML 转义
// 前端职责：只判断"含白名单标签"或"纯文本"，不再做任何转义/解码
const BIO_TAG_RE = /<\/?(p|br|b|i|u|s|strong|em)(\s|\/|>)/i;
const BIO_BAD_TAG_RE = /<(?!\/?(p|br|b|i|u|s|strong|em)(\s*\/?>|$))/i;

function renderBio(bio) {
  let b = String(bio || '').trim();
  if (!b) return '<p>啥也木有</p>';

  // 含非白名单标签 → 整体转义（兜底，服务端已过滤）
  if (BIO_BAD_TAG_RE.test(b)) {
    b = b.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  } else if (BIO_TAG_RE.test(b)) {
    // 只含白名单标签 → 显式清洗属性兜底
    // 服务端正则已拦住带属性标签，这里再做一次防未来正则被改弱
    return b.replace(/<(\/?)(p|br|b|i|u|s|strong|em)\b[^>]*>/gi, function (_match, slash, name) {
      const lower = name.toLowerCase();
      return lower === 'br' ? '<br />' : '<' + slash + lower + '>';
    });
  }

  // 纯文本：按行分段
  const lines = b.split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === '') continue;
    out.push('<p>' + lines[i] + '</p>');
  }
  return out.join('');
}

function renderUserPage(user, published, drafts, viewer, isSelf, isOwnerViewing, isAdminViewing) {
  const initial = (user.username || '?').charAt(0).toUpperCase();
  const color = avatarColor(user.username);
  const totalCount = published.length + drafts.length;
  const created = user.created_at ? formatBeijingDay(user.created_at) : '';

  let avatarHtml;
  if (user.avatar_url) {
    avatarHtml = `<img class="user-avatar-big" src="${esc(user.avatar_url)}" alt="${esc(user.username)}">`;
  } else {
    avatarHtml = `<div class="user-avatar-big" style="background:${color}">${esc(initial)}</div>`;
  }

  // 关注按钮：自己看不到
  const followBtnHtml = isSelf
    ? ''
    : `
    <button type="button" class="user-follow-btn" id="uaFollowBtn"
            data-target-id="${user.id}">
      <span class="follow-label">关注</span>
      <span class="follow-count" id="uaFollowCount"></span>
    </button>`;

  const publishedItems = published
    .map(function (p) {
      const path = String(p.path || '')
        .replace(/^\//, '')
        .replace(/\.html?$/i, '');
      const title = stripHtml(p.title || p.path);
      const date = p.date || '';
      return `<li class="user-page-item">
      <a href="/${esc(path)}">${esc(title)}</a>
      <span class="user-page-meta">
        <span class="sb-badge ready">已上线</span>${date ? ' · ' + esc(date) : ''}
      </span>
    </li>`;
    })
    .join('');

  const draftItems = drafts
    .map(function (d) {
      const path = String(d.path || '')
        .replace(/^\//, '')
        .replace(/\.html?$/i, '');
      const title = stripHtml(d.title || d.path);
      const date = d.date || '';
      const status = d.status || 'pending';
      const statusLabel =
        { pending: '待审', revision: '修改中', ready: '可上线' }[status] || status;
      return `<li class="user-page-item">
      <a href="/${esc(path)}" target="_blank" rel="noopener">${esc(title)}</a>
      <span class="user-page-meta">
        <span class="sb-badge ${esc(status)}">${esc(statusLabel)}</span>${date ? ' · ' + esc(date) : ''}
      </span>
    </li>`;
    })
    .join('');

  let allItems = publishedItems + draftItems;
  if (!allItems) {
    allItems = '<li class="user-page-empty">TA 还没有创建任何页面</li>';
  }

  // 管理 tab —— 站长或管理员查看别人时出现
  let adminTabHtml = '';
  let adminPaneHtml = '';
  if ((isOwnerViewing || isAdminViewing) && !isSelf) {
    const now = Date.now();
    const targetMuted = (Number(user.mute_until) || 0) > now;
    const targetBanned = (Number(user.ban_until) || 0) > now;

    let btns = '';

    btns += `<button type="button" class="user-admin-btn" id="uaWarn">警告</button>`;

    btns += `<button type="button" class="user-admin-btn" id="uaToggleMute" data-mode="${targetMuted ? 'unmute' : 'mute'}">${targetMuted ? '解除禁言' : '禁言'}</button>`;

    btns += `<button type="button" class="user-admin-btn" id="uaToggleBan" data-mode="${targetBanned ? 'unban' : 'ban'}">${targetBanned ? '解除封禁' : '封禁'}</button>`;

    if (isOwnerViewing) {
      btns += `<button type="button" class="user-admin-btn" id="uaToggleAdmin">${user.is_admin ? '取消管理员' : '设为管理员'}</button>`;
    }

    if (isOwnerViewing) {
      btns += `<button type="button" class="user-admin-btn" id="uaToggleTrust">${user.trusted ? '不再信任此用户' : '信任此用户'}</button>`;
    }

    if (isOwnerViewing) {
      btns +=
        '<button type="button" class="user-admin-btn danger" id="uaTransferOwner">接替站长身份</button>';
    }

    adminTabHtml = '<li class="user-tab" data-tab="admin">管理</li>';
    adminPaneHtml = `<div class="user-pane" data-pane="admin" hidden>
        <div class="user-pane-title">管理</div>
        <div class="user-admin-actions">${btns}</div>
        <div class="user-warn-history" id="uaWarnHistory" hidden>
          <div class="user-warn-history-title">警告记录</div>
          <div class="user-warn-history-list" id="uaWarnHistoryList">正在加载…</div>
        </div>
      </div>`;
  }

  // 消息 tab —— 仅本人可见
  let messagesTabHtml = '';
  let messagesPaneHtml = '';
  if (isSelf) {
    messagesTabHtml =
      '<li class="user-tab" data-tab="messages" id="userMessagesTab">消息<span class="user-tab-badge" id="userMessagesBadge" hidden>0</span></li>';
    messagesPaneHtml = `<div class="user-pane" data-pane="messages" hidden>
        <div class="user-pane-title">消息</div>
        <div class="user-messages" id="userMessagesList">
          <div class="user-messages-loading">正在加载…</div>
        </div>
      </div>`;
  }

  // 设置 tab 仅自己可见
  let settingsTabHtml = '';
  let settingsPaneHtml = '';
  if (isSelf) {
    settingsTabHtml = '<li class="user-tab" data-tab="settings">设置</li>';
    settingsPaneHtml = `<div class="user-pane" data-pane="settings" hidden>
        <div class="user-pane-title">设置</div>

        <div class="settings-section">
          <div class="settings-section-title">基础设置</div>
          <div class="user-settings-actions">
            <button type="button" class="user-setting-btn" id="usChangeUsername">更改用户名</button>
            <button type="button" class="user-setting-btn" id="usChangePassword">更改密码</button>
            <button type="button" class="user-setting-btn" id="usEditAvatar">上传头像</button>
            <button type="button" class="user-setting-btn" id="usEditBio">修改个人简介</button>
            <div class="bio-editor" id="bioEditor" hidden>
              <div class="bio-editor-simple" id="bioSimple">
                <textarea id="bioTextarea" placeholder="在此输入个人简介，换行会自动分段"></textarea>
              </div>
              <div class="bio-editor-advanced" id="bioAdvanced" hidden>
                <label class="bio-editor-label">CSS</label>
                <textarea id="bioCss" placeholder=".user-bio { color: ... }"></textarea>
                <label class="bio-editor-label">HTML</label>
                <textarea id="bioHtml" placeholder="&lt;p&gt;正文&lt;/p&gt;"></textarea>
              </div>
              <div class="bio-editor-actions">
                <button type="button" class="bio-editor-btn" id="bioAdvancedToggle">高级设置</button>
                <div class="bio-editor-actions-right">
                  <button type="button" class="bio-editor-btn" id="bioCancel">取消</button>
                  <button type="button" class="bio-editor-btn primary" id="bioSave">保存</button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-section-title">消息设置</div>
          <p style="font-size:0.82rem;color:var(--text-muted);margin:0 0 8px;line-height:1.6;">
            关闭后，对应类型的通知<strong>仍然会发送</strong>到你的消息列表，但不再出现红点。
          </p>
          <div class="settings-row">
            <label class="settings-row-label" for="usNotifyLike">点赞 / 评分</label>
            <select class="settings-select" id="usNotifyLike">
              <option value="1">开启</option>
              <option value="0">关闭</option>
            </select>
          </div>
          <div class="settings-row">
            <label class="settings-row-label" for="usNotifyReply">回复 / 评论</label>
            <select class="settings-select" id="usNotifyReply">
              <option value="1">开启</option>
              <option value="0">关闭</option>
            </select>
          </div>
          <div class="settings-row">
            <label class="settings-row-label" for="usNotifyMention">@ 提及</label>
            <select class="settings-select" id="usNotifyMention">
              <option value="1">开启</option>
              <option value="0">关闭</option>
            </select>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-section-title">邮箱</div>
          <p style="font-size:0.82rem;color:var(--text-muted);margin:0 0 8px;line-height:1.6;">
            邮箱用于登录与找回账号，也可以直接用邮箱验证码登录。
          </p>
          ${
            user.email
              ? `<div class="settings-row">
            <span class="settings-row-label">已绑定</span>
            <span style="font-size:0.85rem;color:var(--text-secondary);">${esc(maskEmail(user.email))}</span>
          </div>`
              : `<div class="settings-row">
            <span class="settings-row-label">状态</span>
            <span style="font-size:0.85rem;color:#e0a050;">未绑定</span>
          </div>
          <div class="settings-row" style="display:flex;gap:8px;">
            <input type="email" id="usBindEmail" placeholder="输入邮箱" autocomplete="email"
              style="flex:1;padding:6px 10px;border:1px solid var(--border-light);border-radius:4px;background:var(--bg-input);color:var(--text-primary);font-size:0.85rem;">
            <button type="button" class="user-setting-btn" id="usSendBindCode" style="white-space:nowrap;">获取验证码</button>
          </div>
          <div class="settings-row" style="display:flex;gap:8px;">
            <input type="text" id="usBindCode" placeholder="邮箱验证码" autocomplete="one-time-code" maxlength="6"
              style="flex:1;padding:6px 10px;border:1px solid var(--border-light);border-radius:4px;background:var(--bg-input);color:var(--text-primary);font-size:0.85rem;">
            <button type="button" class="user-setting-btn primary" id="usBindEmailSubmit" style="white-space:nowrap;">绑定</button>
          </div>
          <div id="usBindEmailMsg" style="font-size:0.8rem;margin-top:6px;min-height:1.2em;"></div>`
          }
        </div>

        <div class="settings-section">
          <div class="settings-section-title">偏好设置</div>
          <div class="settings-row">
            <label class="settings-row-label" for="usThemeMode">明暗主题</label>
            <select class="settings-select" id="usThemeMode">
              <option value="dark">暗色</option>
              <option value="light">亮色</option>
            </select>
          </div>
          <div class="settings-row">
            <span class="settings-row-label">
              自定义颜色主题
              <span style="font-size:.7rem;color:#c08030;border:1px solid #c08030;border-radius:3px;padding:0 4px;margin-left:6px;">实验性</span>
            </span>
            <button type="button" class="user-setting-btn" id="usCustomColorOpen">更改</button>
          </div>

          <!-- 取色弹窗：默认隐藏，点「更改」后出现 -->
          <div class="cc-modal" id="usCustomColorModal" hidden>
            <div class="cc-dialog" role="dialog" aria-label="自定义颜色主题">
              <div class="cc-tabs" role="tablist">
                <button type="button" class="cc-tab" data-view="wheel" role="tab">圆形色盘</button>
                <button type="button" class="cc-tab" data-view="square" role="tab">方形色盘</button>
                <button type="button" class="cc-tab" data-view="rgb" role="tab">RGB</button>
              </div>

              <div class="cc-body" id="usColorPickerRoot"></div>

              <div class="cc-hex-row">
                <span class="cc-hex-label">#</span>
                <input type="text" id="usCcHex" class="cc-hex-input" maxlength="7" spellcheck="false">
                <span class="cc-compare">
                  <span class="cc-swatch cc-swatch-old" id="usCcOld" title="原来的颜色"></span>
                  <span class="cc-arrow">→</span>
                  <span class="cc-swatch cc-swatch-new" id="usCcNew" title="选中的颜色"></span>
                </span>
                <label class="cc-mix">
                  <span>上色强度</span>
                  <input type="range" id="usCcMix" min="0" max="100" value="60" class="cc-mix-range">
                  <span id="usCcMixVal" class="cc-mix-val">60%</span>
                </label>
              </div>

              <div class="cc-actions">
                <button type="button" class="user-setting-btn primary" id="usCcApply">应用</button>
                <button type="button" class="user-setting-btn" id="usCcCancel">取消</button>
                <button type="button" class="user-setting-btn" id="usCcReset">恢复默认</button>
              </div>
            </div>
          </div>

          <div class="settings-row">
            <label class="settings-row-label" for="usTabSize">Tab 键缩进</label>
            <select class="settings-select" id="usTabSize">
              <option value="1">1</option>
              <option value="2">2</option>
              <option value="3">3</option>
              <option value="4">4</option>
              <option value="5">5</option>
              <option value="6">6</option>
              <option value="8">8</option>
              <option value="10">10</option>
              <option value="12">12</option>
            </select>
          </div>
          <div class="settings-row">
            <label class="settings-row-label" for="usShowFrame">页面框架显示</label>
            <select class="settings-select" id="usShowFrame">
              <option value="1">开启</option>
              <option value="0">关闭</option>
            </select>
          </div>
        </div>

        <div class="settings-section settings-section-danger">
          <div class="settings-section-title">危险设置</div>
          <div class="user-settings-actions">
            <button type="button" class="user-setting-btn" id="usLogout">退出登录</button>
            <button type="button" class="user-setting-btn danger" id="usDeleteAccount">注销账号</button>
          </div>
        </div>

      </div>`;
  }

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>${esc(user.username)} · Face's World维基</title>
  <script src="/js/theme-init.js"></script>
  <script src="/js/custom-color-early.js"></script>
  <link rel="preload" href="/fonts/InterVariable.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/css/common.css">
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
  <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
  <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">
  <link rel="manifest" href="/site.webmanifest">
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
    <main class="page-container">
      <div class="region-content">
        <div class="user-header-block">
          ${avatarHtml}
          <div class="user-header-info">
            <div class="user-header-name">${esc(user.username)}${roleTag(user)}</div>
            <div class="user-header-id">UID: ${user.id}</div>
            <div class="user-header-meta">${created ? '加入于 ' + esc(created) + ' · ' : ''}共创建 ${totalCount} 个页面</div>
          </div>
          ${followBtnHtml}
        </div>
        <div class="user-layout">
          <aside class="user-nav">
            <ul class="user-tab-list">
              <li class="user-tab active" data-tab="bio">个人简介</li>
              <li class="user-tab" data-tab="pages">创建的页面</li>
              ${messagesTabHtml}
              ${settingsTabHtml}
              ${adminTabHtml}
            </ul>
          </aside>
          <section class="user-content">
            <div class="user-pane active" data-pane="bio">
              <div class="user-pane-title">个人简介</div>
              ${user.bio_css ? '<style>' + user.bio_css + '</style>' : ''}
              <div class="user-bio">${renderBio(user.bio)}</div>
            </div>
            <div class="user-pane" data-pane="pages" hidden>
              <div class="user-pane-title">创建的页面</div>
              <ul class="user-page-list">${allItems}</ul>
            </div>
            ${messagesPaneHtml}
            ${settingsPaneHtml}
            ${adminPaneHtml}
          </section>
        </div>
      </div>
    </main>
    <footer class="site-footer"></footer>
  </div>

  <script src="/js/boot.js" data-preset="user"></script>
  <script src="/js/color-picker.js"></script>
  <script>window.fw = window.fw || {}; window.fw.userPageData = ${JSON.stringify({
    username: user.username,
    userId: user.id,
    isSelf: isSelf,
    isOwnerViewing: isOwnerViewing,
    isAdminViewing: isAdminViewing,
    bio: user.bio || '',
    bio_css: user.bio_css || '',
    tabSize: user.tab_size || 2,
    showFrame: user.show_frame !== 0,
    notifyLike: user.notify_like !== 0,
    notifyReply: user.notify_reply !== 0,
    notifyMention: user.notify_mention !== 0,
    // 邮箱绑定状态。完整地址不下发，只给掩码。
    emailBound: !!user.email,
    emailMasked: maskEmail(user.email),
  }).replace(/</g, '\\u003c')};</script>
  <script src="/js/user-page.js"></script>
</body>
</html>`;
}

function renderNotFound(username) {
  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="dark">
<head>
  <meta charset="UTF-8">
  <title>用户不存在 · Face's World维基</title>
  <script src="/js/theme-init.js"></script>
  <script src="/js/custom-color-early.js"></script>
  <link rel="preload" href="/fonts/InterVariable.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/css/common.css">
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
  <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
  <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">
  <link rel="manifest" href="/site.webmanifest">
</head>
<body>
  <aside class="left-sidebar" id="leftSidebar"></aside>
  <button class="sidebar-toggle" id="sidebarToggle" aria-label="切换侧栏">
    <span class="hamburger-box"><span class="hamburger-line"></span><span class="hamburger-line"></span><span class="hamburger-line"></span></span>
  </button>
  <div class="wiki-wrapper">
    <header class="site-header"></header>
    <main class="page-container">
      <div class="region-content">
        <div class="page-title">用户不存在</div>
        <p>未找到用户 <strong>${esc(username)}</strong>。</p>
      </div>
    </main>
    <footer class="site-footer"></footer>
  </div>

  <script src="/js/boot.js" data-preset="user"></script>
</body>
</html>`;
}

export async function onRequestGet(context) {
  const { params, env, request } = context;
  const rawParam = (params.username || '').trim();

  if (!rawParam) {
    return new Response(renderNotFound(''), {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }

  // 纯数字 → 按用户 ID 查询
  // 用户名已禁止纯数字（validateUsername 有拦截），数字路径不会和用户名冲突。
  // 用 isSafeInteger 挡掉超长数字，避免 Number() 精度丢失后命中不相关的 id。
  let numericId = null;
  if (/^\d+$/.test(rawParam)) {
    const n = Number(rawParam);
    if (Number.isSafeInteger(n) && n > 0) numericId = n;
  }

  try {
    let user;
    if (numericId !== null) {
      user = await env.DB.prepare(
        'SELECT id, username, bio, bio_css, avatar_url, is_admin, is_owner, former_owner, created_at, mute_until, ban_until, tab_size, show_frame, trusted, notify_like, notify_reply, notify_mention FROM users WHERE id = ?',
      )
        .bind(numericId)
        .first();
    } else {
      user = await env.DB.prepare(
        'SELECT id, username, bio, bio_css, avatar_url, is_admin, is_owner, former_owner, created_at, mute_until, ban_until, tab_size, show_frame, trusted, notify_like, notify_reply, notify_mention FROM users WHERE username = ?',
      )
        .bind(rawParam)
        .first();
    }

    if (!user) {
      return new Response(renderNotFound(rawParam), {
        status: 404,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    // 老链接兼容：用用户名访问时 301 跳到 UID 链接。
    //
    // 原因：用户名可变且可被他人重新占用。原号主注销后，新用户注册同名
    // 账号会"继承"所有指向旧主页的链接，指向错误的人。UID 永不变，
    // 因此统一用 UID 作为规范地址。
    //
    // 注意：只对用户名形态做跳转，数字路径本身就是规范地址。
    if (numericId === null) {
      const canonical = '/users/' + user.id;
      const url = new URL(request.url);
      if (url.pathname !== canonical) {
        return new Response(null, {
          status: 301,
          headers: { Location: canonical + url.search },
        });
      }
    }

    const viewer = await getUserFromRequest(request, env);
    const isSelf = !!(viewer && viewer.id === user.id);

    let isOwnerViewing = false;
    let isAdminViewing = false;
    if (viewer) {
      const viewerRow = await env.DB.prepare('SELECT is_owner, is_admin FROM users WHERE id = ?')
        .bind(viewer.id)
        .first();
      isOwnerViewing = !!(viewerRow && viewerRow.is_owner);
      isAdminViewing = !!(viewerRow && (viewerRow.is_admin || viewerRow.is_owner));
    }

    let drafts = [];
    let published = [];

    try {
      try {
        published = await listPagesByAuthor(env, user.id);
      } catch (e) {
        console.warn('[user-page] 读 D1 pages 失败:', e.message);
        published = [];
      }

      drafts = await listDraftsByAuthor(env, user.id);
    } catch (e) {
      // 读取失败不影响用户信息
    }

    return new Response(
      renderUserPage(user, published, drafts, viewer, isSelf, isOwnerViewing, isAdminViewing),
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    );
  } catch (e) {
    return new Response('<pre>Error: ' + esc(e.message || String(e)) + '</pre>', {
      status: 500,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
}
