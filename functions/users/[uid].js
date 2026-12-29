// 用户主页：/users/{uid}
//
// 文件名里的 [uid] 是**动态路由占位符**（Cloudflare Pages 语义），
// 形如 /users/任意一段/ 的请求都会进到这里，值通过 context.params.uid 取。
//
// 取名 uid 而不是 username 是因为**规范地址就是 UID**：
//   · 用户名可变，且原号主注销后可能被他人重新注册沿用，链接会指向错人
//   · UID 永不变，所以下面 onRequestGet 会对用户名形态做 301 跳到 /users/<uid>
//   · 前端拼链接也优先用 uid（见 js/account.js 的 userLink）
//
// 但占位符名字不影响路由匹配 —— [uid] 与 [username] 匹配的 URL 集合完全相同。
// 下面仍保留"纯数字按 ID、其余按用户名"的分支，是为了让老链接
// /users/A_weixiao 能 301 到规范地址，而不是 404。
//
// 左侧三栏：个人简介 / 创建的页面 / 设置（仅自己可见）
// 站长看别人页面时多一个"管理"栏

import { getUserFromRequest } from '../_lib/auth.js';
import { listDraftsByAuthor } from '../_lib/drafts.js';
import { listPagesByAuthor } from '../_lib/pages.js';
import { listUserEmails, maskEmail } from '../_lib/user-emails.js';
import { esc, stripHtml, formatBeijingDay } from '../_lib/util.js';

function avatarColor(username) {
  let hue = 0;
  for (let i = 0; i < username.length; i++) {
    hue = (hue * 31 + username.charCodeAt(i)) % 360;
  }
  return 'hsl(' + hue + ',55%,38%)';
}

function roleTag(user) {
  if (user.is_owner) return '<span class="role-tag owner">站长</span>';
  if (user.former_owner) return '<span class="role-tag former-owner">旧站长</span>';
  if (user.is_admin) return '<span class="role-tag admin">管理员</span>';
  return '';
}

// 白名单必须与 functions/api/account/update-profile.js 的 ALLOWED_BIO_TAGS 完全一致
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

function renderUserPage(
  user,
  published,
  drafts,
  viewer,
  isSelf,
  isOwnerViewing,
  isAdminViewing,
  emailInfo,
) {
  // 邮箱信息由调用方查出后传入；缺省时按"无邮箱"处理
  const emailList = (emailInfo && emailInfo.emailList) || [];
  const emailCount = (emailInfo && emailInfo.emailCount) || 0;
  const githubLinked = !!(emailInfo && emailInfo.githubLinked);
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

  // 页面列表：标题是可点击的条目，状态与日期放到右侧的弱化元信息里。
  // 线上历史记录的 path 可能是 theme-xxx.html，这里只做展示和链接，不改动原始路径。
  const pageDate = function (value) {
    if (!value) return '';
    return String(value).replace(/^(\d{4}-\d{2}-\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/, '$1');
  };

  const publishedItems = published
    .map(function (p) {
      const path = String(p.path || '')
        .replace(/^\//, '')
        .replace(/\.html?$/i, '');
      const title = stripHtml(p.title || p.path);
      const date = pageDate(p.date);
      return `<li class="user-page-item">
      <a href="/${esc(path)}">${esc(title)}</a>
      <span class="user-page-meta">
        <span class="sb-badge ready">已上线</span>${date ? '<span class="user-page-date">' + esc(date) + '</span>' : ''}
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
      const date = pageDate(d.date);
      const status = d.status || 'revision';
      const statusLabel = { pending: '待审', revision: '修改中' }[status] || '未知';
      return `<li class="user-page-item">
      <a href="/${esc(path)}" target="_blank" rel="noopener">${esc(title)}</a>
      <span class="user-page-meta">
        <span class="sb-badge ${esc(status)}">${esc(statusLabel)}</span>${date ? '<span class="user-page-date">' + esc(date) + '</span>' : ''}
      </span>
    </li>`;
    })
    .join('');

  const pageCount = published.length + drafts.length;
  let allItems = publishedItems + draftItems;
  if (!allItems) {
    allItems = '<li class="user-page-empty">TA 还没有创建任何页面</li>';
  }

  const draftCount = drafts.length;
  const pagesSummary = published.length
    ? (published.length + ' 个已上线' + (draftCount ? ' · ' + draftCount + ' 个草稿' : ''))
    : (draftCount ? draftCount + ' 个草稿' : '暂无创作');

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
          <div class="settings-row">
            <span class="settings-row-label">已绑定邮箱</span>
            <button type="button" class="user-setting-btn" id="usOpenEmails">查看</button>
          </div>

          <!-- 邮箱列表弹窗 -->
          <div class="em-modal" id="usEmailsModal" hidden>
            <div class="em-dialog" role="dialog" aria-label="已绑定邮箱">
              <div class="em-title">已绑定邮箱</div>
              <div class="em-list" id="usEmailList"></div>
              <div class="em-msg" id="usEmailListMsg" role="status" aria-live="polite"></div>
              <div class="em-actions">
                <button type="button" class="user-setting-btn" id="usAddEmail">添加邮箱</button>
              </div>
            </div>
          </div>

          <!-- 添加邮箱弹窗（叠在列表弹窗之上） -->
          <div class="em-modal em-modal-top" id="usAddEmailModal" hidden>
            <div class="em-dialog" role="dialog" aria-label="添加邮箱">
              <div class="em-title">添加邮箱</div>
              <div class="em-form">
                <div class="em-form-row">
                  <input type="email" id="usBindEmail" placeholder="输入邮箱" autocomplete="email">
                  <button type="button" class="user-setting-btn" id="usSendBindCode">获取验证码</button>
                </div>
                <div class="em-form-row">
                  <input type="text" id="usBindCode" placeholder="邮箱验证码" autocomplete="one-time-code" maxlength="6">
                </div>
                <div class="em-form-row">
                  <input type="password" id="usBindPassword" placeholder="当前密码（也可使用 GitHub 重新验证）" autocomplete="current-password">
                </div>
                <div class="em-form-row">
                  <button type="button" class="user-setting-btn" id="usReauthGithub">使用 GitHub 重新验证</button>
                </div>
                <div class="em-hint" id="usReauthHint">GitHub 重新验证成功后，10 分钟内可免密码完成邮箱变更。</div>
                <div id="usBindEmailMsg" class="em-msg"></div>
              </div>
              <div class="em-actions">
                <button type="button" class="user-setting-btn primary" id="usBindEmailSubmit">确认</button>
              </div>
            </div>
          </div>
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
              自定义颜色主题<span class="cc-experimental">实验性</span>
            </span>
            <button type="button" class="user-setting-btn cc-change-btn" id="usCustomColorOpen">更改</button>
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
            <span class="settings-row-label">
              样式
              <span class="settings-row-hint">来自下载中心已启用的 CSS 插件</span>
            </span>
            <!--
              可搜索下拉。选项由 user-page.js 异步填充
              （/api/downloads/enabled-css）。
              data-searchable 让 fwSelect 渲染搜索框 —— 插件可能很多，
              滚动找太慢。
            -->
            <select class="settings-select" id="usStylePlugin" data-searchable>
              <option value="">（默认样式）</option>
            </select>
          </div>
        </div>

        <!-- 应用设置：仅当页面运行在桌面应用内、且应用版本 >= 1.1.0-alpha 时显示（由 settings/app.js 判定）；含更新设置、最小化到托盘、开机自启 -->
        <div class="settings-section" id="usAppSection" hidden>
          <div class="settings-section-title">应用设置</div>
          <div class="settings-row" id="usAppUpdateRow" hidden>
            <label class="settings-row-label" for="usAppUpdateChannel">
              更新设置
              <span class="settings-row-hint" id="usAppUpdateHint">选择自动更新的版本范围</span>
            </label>
            <select class="settings-select" id="usAppUpdateChannel">
              <option value="stable">正式版</option>
              <option value="beta">测试版</option>
            </select>
          </div>
          <div class="settings-row" id="usAppTrayRow" hidden>
            <label class="settings-row-label" for="usAppMinimizeToTray">
              最小化到托盘
              <span class="settings-row-hint" id="usAppTrayHint">关闭窗口时隐藏到托盘（macOS 为菜单栏），后台继续运行</span>
            </label>
            <input type="checkbox" id="usAppMinimizeToTray" aria-describedby="usAppTrayHint">
          </div>
          <div class="settings-row" id="usAppAutoStartRow" hidden>
            <label class="settings-row-label" for="usAppAutoStart">
              开机自启
              <span class="settings-row-hint" id="usAppAutoStartHint">登录系统后自动启动 Face's World</span>
            </label>
            <input type="checkbox" id="usAppAutoStart" aria-describedby="usAppAutoStartHint">
          </div>
          <div class="settings-row" id="usAppVersionRow" hidden>
            <span class="settings-row-label">
              当前版本
              <span class="settings-row-hint" id="usAppVersionHint">正在读取…</span>
            </span>
            <button type="button" class="user-setting-btn" id="usAppCheckUpdate">检查更新</button>
          </div>
          <div class="settings-row" id="usAppLogRow" hidden>
            <span class="settings-row-label">
              日志
              <span class="settings-row-hint" id="usAppLogHint">遇到问题时打开日志目录查看 app.log</span>
            </span>
            <button type="button" class="user-setting-btn" id="usAppOpenLog">打开日志目录</button>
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
  <script src="/js/color-luma.js"></script>
  <script src="/js/custom-color-early.js"></script>
  <link rel="preload" href="/fonts/InterVariable.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/css/common.css">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
  <link rel="manifest" href="/site.webmanifest">
</head>
<body>
  <aside class="left-sidebar" id="leftSidebar"></aside>
  <button class="sidebar-toggle" id="sidebarToggle" aria-label="切换侧栏">
  </button>
  <div class="wiki-wrapper">
    <header class="site-header"></header>
    <main class="page-container">
      <div class="region-content">
        <div class="user-header-block">
          <div class="user-header-main">
            ${avatarHtml}
            <div class="user-header-info">
              <div class="user-header-name">${esc(user.username)}${roleTag(user)}</div>
              <div class="user-header-meta">
                <span>UID ${esc(user.id)}</span>
                <span class="user-header-sep" aria-hidden="true">·</span>
                <span>加入于 ${created ? esc(created) : '未知'}</span>
                <span class="user-header-sep" aria-hidden="true">·</span>
                <span>创作 ${totalCount} 页</span>
              </div>
            </div>
            ${followBtnHtml}
          </div>
        </div>
        <div class="user-layout">
          <nav class="user-nav" aria-label="个人主页导航">
            <ul class="user-tab-list">
              <li class="user-tab active" data-tab="bio">个人简介</li>
              <li class="user-tab" data-tab="pages">创建的页面<span class="user-tab-count">${pageCount}</span></li>
              ${messagesTabHtml}
              ${settingsTabHtml}
              ${adminTabHtml}
            </ul>
          </nav>
          <section class="user-content">
            <div class="user-pane active" data-pane="bio">
              ${user.bio_css ? '<style>' + user.bio_css + '</style>' : ''}
              <div class="user-bio${user.bio ? '' : ' is-empty'}">${renderBio(user.bio)}</div>
            </div>
            <div class="user-pane" data-pane="pages" hidden>
              <div class="user-pane-head">
                <div class="user-pane-title">创建的页面</div>
                <div class="user-pane-summary">${pagesSummary}</div>
              </div>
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

  <!--
    页面数据必须在 boot.js 之前注入。

    boot.js 用 document.write 同步插入全部模块并立即执行，其中 user-page
    的各面板会读 window.fw.userPageData 来决定绑哪些面板（isSelf 等）。
    这段要是排在 boot.js 后面，模块执行时数据还不存在，消息 / 设置 / 管理
    三个面板会静默地全部不绑 —— 页面看着正常，只是点了没反应。

    另外这里不再单独引 /js/user-page.js：boot.js 的 user 预设里已经含它。
    两处都引会让入口执行两次，面板绑两遍（点一次关注发两次请求）。
  -->
  <script>window.fw = window.fw || {}; window.fw.userPageData = ${JSON.stringify({
    username: user.username,
    userId: user.id,
    isSelf: isSelf,
    isOwnerViewing: isOwnerViewing,
    isAdminViewing: isAdminViewing,
    bio: user.bio || '',
    bio_css: user.bio_css || '',
    tabSize: user.tab_size || 2,
    notifyLike: user.notify_like !== 0,
    notifyReply: user.notify_reply !== 0,
    notifyMention: user.notify_mention !== 0,
    // 邮箱绑定状态（支持多邮箱）。完整地址不下发，只给掩码。
    emailBound: emailCount > 0,
    emailCount: emailCount,
    emailMasked: emailCount > 0 ? maskEmail(emailList[0].email) : '',
    // 当前账号是否已关联 GitHub：决定设置页是否显示「使用 GitHub 重新验证」。
    githubLinked: githubLinked,
  }).replace(/</g, '\\u003c')};</script>
  <script src="/js/boot.js?v=20261227-5" data-preset="user"></script>
  <script src="/js/color-picker.js"></script>
</body>
</html>`;
}

/** 错误页（403/404/500 通用版式）
 *
 * 与根目录的 403.html / 404.html / 500.html 保持同一套视觉：
 * 大号状态码 + 标题 + 两行描述 + 操作按钮 + 表情收尾。
 *
 * 这些静态页面向的是"整站级"错误；这里面向的是"某个路由内部的错误"
 * （如用户主页查不到人）。两者版式一致，用户观感统一。
 *
 * @param {Object} o
 *   o.code    状态码文本，如 '404'
 *   o.title   标题，如 '页面不存在'
 *   o.lines   描述段落数组
 *   o.action  操作按钮 { href, label, primary } 或 null
 *   o.detail  可选的技术信息（仅 500 用）
 */
function renderErrorPage(o) {
  const actionHtml = o.action
    ? `<a href="${esc(o.action.href)}" class="sorry-btn${o.action.primary ? ' primary' : ''}">${esc(o.action.label)}</a>`
    : '';

  const detailHtml = o.detail
    ? `<details class="sorry-detail" open>
         <summary>查看技术信息</summary>
         <pre>${esc(o.detail)}</pre>
       </details>`
    : '';

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(o.title)} · Face's World维基</title>
  <meta name="description" content="Face's World维基 - ${esc(o.title)}">
  <script src="/js/theme-init.js"></script>
  <script src="/js/color-luma.js"></script>
  <script src="/js/custom-color-early.js"></script>
  <link rel="preload" href="/fonts/InterVariable.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/css/common.css">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
  <link rel="manifest" href="/site.webmanifest">
  <style>
    .sorry-content { text-align: center; padding: 50px 20px 20px; }
    .sorry-code {
      font-size: 6rem; font-weight: bold; letter-spacing: 12px;
      color: var(--text-primary); line-height: 1; margin-bottom: 22px;
      text-shadow: 0 0 40px rgba(200, 200, 200, 0.12); user-select: none;
    }
    .sorry-title {
      font-size: 1.6rem; color: var(--text-primary); letter-spacing: 6px;
      margin-bottom: 20px; font-weight: normal;
    }
    .sorry-desc {
      color: var(--text-secondary); font-size: 0.95rem; line-height: 1.9;
      max-width: 540px; margin: 0 auto 28px;
    }
    .sorry-desc p { margin-bottom: 6px; }
    .sorry-detail { max-width: 620px; margin: 0 auto 24px; text-align: left; }
    .sorry-detail summary {
      cursor: pointer; font-size: 0.82rem; color: var(--text-muted);
      text-align: center; padding: 6px 0; user-select: none;
    }
    .sorry-detail summary:hover { color: var(--text-link); }
    .sorry-detail pre {
      margin-top: 10px; padding: 12px 14px; background: var(--bg-card);
      border: 1px solid var(--border-light); border-radius: 4px;
      font-family: var(--font-mono); font-size: 0.78rem; line-height: 1.6;
      color: var(--text-secondary); white-space: pre-wrap; word-break: break-all;
      overflow: auto; max-height: 240px;
    }
    .sorry-actions {
      display: flex; gap: 12px; justify-content: center;
      flex-wrap: wrap; margin-bottom: 30px;
    }
    .sorry-btn {
      display: inline-block; padding: 10px 30px; background: var(--bg-card);
      border: 1px solid var(--border-light); color: var(--text-link);
      text-decoration: none; font-family: inherit; font-size: 0.92rem;
      letter-spacing: 2px; border-radius: 4px; cursor: pointer;
      transition: background 0.2s cubic-bezier(0.4, 0, 0.2, 1), color 0.2s cubic-bezier(0.4, 0, 0.2, 1), border-color 0.2s cubic-bezier(0.4, 0, 0.2, 1), transform 0.15s cubic-bezier(0.4, 0, 0.2, 1);
    }
    @media (hover: hover) and (pointer: fine) {
      .sorry-btn:hover {
        background: var(--nav-hover-bg); color: var(--text-link-hover);
        border-color: var(--border-hover); transform: translateY(-2px);
      }
    }
    .sorry-btn.primary { color: var(--text-primary); border-color: var(--border-hover); }
    .sorry-face {
      font-family: serif; font-size: 2rem; color: var(--text-muted);
      letter-spacing: 8px; opacity: 0.45; margin-top: 24px; user-select: none;
    }
    @media (max-width: 768px) {
      .sorry-content { padding: 30px 12px 10px; }
      .sorry-code { font-size: 4rem; letter-spacing: 8px; }
      .sorry-title { font-size: 1.2rem; letter-spacing: 3px; }
      .sorry-face { font-size: 1.5rem; }
    }
  </style>
</head>
<body>
  <aside class="left-sidebar" id="leftSidebar"></aside>
  <button class="sidebar-toggle" id="sidebarToggle" aria-label="切换侧栏">
  </button>
  <div class="wiki-wrapper">
    <header class="site-header"></header>
    <main class="page-container">
      <div class="region-content">
        <div class="sorry-content">
          <div class="sorry-code">${esc(o.code)}</div>
          <div class="sorry-title">${esc(o.title)}</div>
          <div class="sorry-desc">
            ${(o.lines || []).map((t) => '<p>' + esc(t) + '</p>').join('')}
          </div>
          ${detailHtml}
          <div class="sorry-actions">
            <a href="/" class="sorry-btn primary">返回主页</a>
            ${actionHtml}
          </div>
          <div class="sorry-face">=)</div>
        </div>
      </div>
      <div id="fw-license-root"></div>
    </main>
    <footer class="site-footer"></footer>
  </div>
  <script src="/js/boot.js?v=20261227-5" data-preset="base"></script>
</body>
</html>`;
}

function renderNotFound(username) {
  const detail = username ? '未找到用户 ' + username + '。' : '未指定用户。';
  return renderErrorPage({
    code: '404',
    title: '页面不存在',
    lines: [
      detail,
      '这个用户可能已注销，或者链接里的用户名拼错了。',
      '也可能它只是暂时被藏起来了。',
    ],
    action: null,
  });
}

function renderServerError(message) {
  return renderErrorPage({
    code: '500',
    title: '服务器错误',
    lines: ['处理这个请求时出了点问题。', '可能是暂时的故障，刷新一下通常就好了。'],
    action: null,
    detail: message || '',
  });
}

export async function onRequestGet(context) {
  const { params, env, request } = context;
  // 占位符已更名为 [uid]，参数名必须同步改 —— 取错会拿到 undefined，
  // 每个用户主页都会变成 404。
  const rawParam = (params.uid || '').trim();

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

      // 草稿的真实状态不在 drafts 表里（那一列恒为 'revision'），
      // 而在 draft_reviews。这里补一次查询，否则列表会把每篇都标成
      // 「修改中」，分不清哪些正在审核。
      if (drafts.length) {
        try {
          const ph = drafts
            .map(function () {
              return '?';
            })
            .join(',');
          const pr = await env.DB.prepare(
            'SELECT DISTINCT draft_path FROM draft_reviews ' +
              "WHERE status = 'pending' AND draft_path IN (" +
              ph +
              ')',
          )
            .bind.apply(
              null,
              drafts.map(function (d) {
                return d.path;
              }),
            )
            .all();
          const pendingSet = {};
          (pr.results || []).forEach(function (row) {
            pendingSet[row.draft_path] = 1;
          });
          drafts.forEach(function (d) {
            d.status = pendingSet[d.path] ? 'pending' : 'revision';
          });
        } catch (e) {
          console.warn('[user-page] 读审核状态失败:', e && e.message);
          drafts.forEach(function (d) {
            d.status = 'revision';
          });
        }
      }
    } catch (e) {
      // 读取失败不影响用户信息
    }

    // 已绑定邮箱列表（支持多邮箱）。
    //
    // 只在看自己的主页时才会渲染「设置 → 已绑定邮箱」，所以这里也只在
    // isSelf 时查询并下发给模板。原实现无条件查询、无条件写进
    // window.fw.userPageData.emailMasked —— 任何人打开他人主页，查看源码
    // 就能拿到 "a***@example.com" 这个掩码，配合已知域名可缩小到具体邮箱，
    // 属于不必要的信息暴露。
    let emailList = [];
    if (isSelf) {
      try {
        emailList = await listUserEmails(env, user.id);
      } catch (e) {
        console.warn('[user-page] 读取邮箱列表失败:', e.message);
      }
    }
    const emailCount = emailList.length;
    let githubLinked = false;
    if (isSelf) {
      try {
        const linked = await env.DB.prepare(
          'SELECT user_id FROM oauth_accounts WHERE provider = ? AND user_id = ? LIMIT 1',
        )
          .bind('github', user.id)
          .first();
        githubLinked = !!linked;
      } catch (e) {
        // oauth_accounts 尚未迁移（老环境）时按未关联处理。
        githubLinked = false;
      }
    }

    return new Response(
      renderUserPage(user, published, drafts, viewer, isSelf, isOwnerViewing, isAdminViewing, {
        emailList: emailList,
        emailCount: emailCount,
        githubLinked: githubLinked,
      }),
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    );
  } catch (e) {
    // 500 用与 /403、/404 同样的版式渲染，状态码保持 500（不做重定向，
    // 否则客户端看到的是 302，错误语义丢失）。
    // 错误详情渲染在「查看技术信息」折叠区，方便用户回报问题。
    const msg = String((e && e.message) || e || '未知错误').slice(0, 2000);
    return new Response(renderServerError(msg), {
      status: 500,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
}
