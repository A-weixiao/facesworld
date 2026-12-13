// 用户页面交互
// 依赖：fw.esc / fw.ui / fw.util / fw.getCurrentUser / fw.openAuth /
//       fw.displayName / fw.displayNameById / fw.rolesReady
// 数据源：window.fw.userPageData（由 functions/users/[uid].js 服务端渲染注入）
//
// 职责：
//   Tab 切换（所有访客）
//   关注按钮（所有访客，未登录时引导登录）
//   消息面板（仅本人）
//   设置面板（仅本人）
//   管理面板（管理员 / 站长查看他人时）

(function () {
  'use strict';

  const fw = window.fw || {};
  const data = fw.userPageData || {};
  const isSelf = !!data.isSelf;
  const isOwnerViewing = !!data.isOwnerViewing;
  const isAdminViewing = !!data.isAdminViewing;
  const username = data.username || '';
  const targetUserId = data.userId;
  let tabSize = data.tabSize || 2;

  function el(id) {
    return document.getElementById(id);
  }

  // ============================================================
  // 关注按钮
  // ============================================================
  //
  // 初始状态由 GET /api/profile/follow 获取。点击切换关注 / 取关，
  // 成功后以返回的 followerCount 更新按钮文字。
  //
  // 未登录时点击引导登录，不发起请求。

  (function bindFollow() {
    const btn = el('uaFollowBtn');
    if (!btn) return;

    const labelEl = btn.querySelector('.follow-label');
    const countEl = btn.querySelector('.follow-count');
    let isFollowing = false;

    function render(followerCount) {
      btn.classList.toggle('is-following', isFollowing);
      labelEl.textContent = isFollowing ? '已关注' : '关注';
      countEl.textContent = followerCount > 0 ? ' · ' + followerCount : '';
    }

    (async function init() {
      // 未登录或页面未注入 targetUserId 时不要去请求，
      // 否则会发出 /api/profile/follow?targetId=undefined 并拿到 400。
      if (targetUserId == null || targetUserId === '' || targetUserId === 'undefined') return;
      try {
        const r = await fetch('/api/profile/follow?targetId=' + encodeURIComponent(targetUserId), {
          credentials: 'same-origin',
        });
        const d = await r.json();
        if (!r.ok || !d) return;
        isFollowing = !!d.isFollowing;
        render(d.followerCount || 0);
      } catch (e) {
        /* 静默 */
      }
    })();

    btn.addEventListener('click', async function () {
      const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
      if (!cu) {
        if (window.fw.openAuth) window.fw.openAuth('login');
        return;
      }
      if (btn.disabled) return;

      btn.disabled = true;
      const next = !isFollowing;

      try {
        const r = await fetch('/api/profile/follow', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetId: targetUserId,
            action: next ? 'follow' : 'unfollow',
          }),
        });
        const d = await r.json();
        if (r.ok && d.success) {
          isFollowing = next;
          render(d.followerCount || 0);
        } else {
          fw.ui.alert('操作失败：' + ((d && d.error) || '未知错误'), { type: 'error' });
        }
      } catch (e) {
        fw.ui.alert('网络错误：' + e.message, { type: 'error' });
      } finally {
        btn.disabled = false;
      }
    });
  })();

  // ============================================================
  // Tab 切换
  // ============================================================
  //
  // 所有访客可切换。可见的 Tab 由服务端根据访客身份决定，
  // 本段仅处理切换交互。

  const tabs = document.querySelectorAll('.user-tab');
  const panes = document.querySelectorAll('.user-pane');
  tabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      const key = this.getAttribute('data-tab');
      tabs.forEach(function (t) {
        t.classList.remove('active');
      });
      this.classList.add('active');
      panes.forEach(function (p) {
        if (p.getAttribute('data-pane') === key) {
          p.hidden = false;
          p.classList.add('active');
        } else {
          p.hidden = true;
          p.classList.remove('active');
        }
      });
    });
  });

  if (isSelf) bindMessages();
  if (isSelf) bindSettings();
  if ((isOwnerViewing || isAdminViewing) && !isSelf) bindAdmin();

  // ============================================================
  // 消息面板
  // ============================================================
  //
  // 首次切换到消息 Tab 时按需加载。进入页面时先拉取一次未读数，
  // 用于红点显示。
  //
  // 消息内容为 Markdown，点击展开后经 fw.renderMarkdown 渲染。
  // 展开时若有未读标记则调用接口标为已读。

  function bindMessages() {
    const tab = document.getElementById('userMessagesTab');
    const badge = document.getElementById('userMessagesBadge');
    const listEl = document.getElementById('userMessagesList');
    if (!tab || !listEl) return;

    let loaded = false;
    let messages = [];

    function esc(s) {
      return window.fw.esc(s);
    }

    function updateBadge(n) {
      if (badge) {
        if (n > 0) {
          badge.textContent = n > 99 ? '99+' : String(n);
          badge.hidden = false;
        } else {
          badge.hidden = true;
        }
      }
      if (typeof window.fw.setUnreadBadge === 'function') {
        window.fw.setUnreadBadge(n);
      }
    }

    function renderList() {
      if (!messages.length) {
        listEl.innerHTML = '<div class="user-messages-empty">暂无消息</div>';
        return;
      }

      listEl.innerHTML = messages
        .map(function (m) {
          // silent = 1 表示用户已关闭该类型通知，不显示未读红竖条
          const isUnread = !m.read_at && !m.silent;

          let senderName;
          if (m.from_username) {
            senderName =
              typeof window.fw.displayName === 'function'
                ? window.fw.displayName(m.from_username, m.from_user_id)
                : esc(m.from_username);
          } else {
            senderName = '<span class="msg-sender-system">系统</span>';
          }

          // 预览文本：剥离 HTML 标签后压缩空白并截断
          const flat = String(m.content || '')
            .replace(/<[^>]*>/g, '')
            .replace(/\s+/g, ' ')
            .trim();
          const preview = flat.length > 60 ? flat.slice(0, 60) + '…' : flat;

          return (
            '<div class="msg-item' +
            (isUnread ? ' msg-unread' : '') +
            '" ' +
            'data-id="' +
            esc(m.id) +
            '">' +
            '<span class="msg-sender">' +
            senderName +
            '</span>' +
            '<span class="msg-preview">' +
            esc(preview) +
            '</span>' +
            '<span class="msg-time">' +
            esc(fw.util.formatTime(m.created_at)) +
            '</span>' +
            '<div class="msg-detail" hidden></div>' +
            '</div>'
          );
        })
        .join('');
    }

    async function fetchMessages() {
      listEl.innerHTML = '<div class="user-messages-loading">正在加载…</div>';
      try {
        const r = await fetch('/api/messages', { credentials: 'same-origin' });
        const d = await r.json();
        if (!d || !Array.isArray(d.messages)) {
          listEl.innerHTML = '<div class="user-messages-empty">加载失败</div>';
          return;
        }
        messages = d.messages;
        updateBadge(d.unread || 0);
        renderList();
        loaded = true;
      } catch (e) {
        listEl.innerHTML =
          '<div class="user-messages-empty">网络错误：' + esc(e.message) + '</div>';
      }
    }

    // 点击展开 / 折叠。点击详情内的链接或在详情中选中文字时不折叠。
    listEl.addEventListener('click', async function (e) {
      const item = e.target.closest && e.target.closest('.msg-item');
      if (!item) return;

      if (e.target.closest && e.target.closest('.msg-detail a')) return;

      if (item.classList.contains('msg-expanded')) {
        const sel = window.getSelection();
        if (sel && sel.toString().length > 0) return;
      }

      const id = item.getAttribute('data-id');
      if (!id) return;
      const m = messages.find(function (x) {
        return x.id === id;
      });
      if (!m) return;

      const detailEl = item.querySelector('.msg-detail');

      if (item.classList.contains('msg-expanded')) {
        item.classList.remove('msg-expanded');
        detailEl.hidden = true;
        return;
      }

      item.classList.add('msg-expanded');
      detailEl.hidden = false;
      detailEl.innerHTML =
        typeof window.fw.renderMarkdown === 'function'
          ? window.fw.renderMarkdown(m.content)
          : esc(m.content).replace(/\n/g, '<br>');

      if (!m.read_at) {
        try {
          const r = await fetch('/api/messages', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: id }),
          });
          const res = await r.json();
          if (res && res.success) {
            m.read_at = Date.now();
            item.classList.remove('msg-unread');
            updateBadge(res.unread || 0);
          }
        } catch (e) {
          // 静默
        }
      }
    });

    tab.addEventListener('click', function () {
      if (!loaded) fetchMessages();
    });

    // 进入页面时拉取一次未读数
    (async function fetchUnread() {
      try {
        const r = await fetch('/api/messages', { credentials: 'same-origin' });
        const d = await r.json();
        if (d && typeof d.unread === 'number') {
          updateBadge(d.unread);
        }
      } catch (e) {
        // 静默
      }
    })();
  }

  // ============================================================
  // 设置面板
  // ============================================================
  //
  // 包含：
  //   头像上传（居中裁剪为 256×256，转换为 PNG）
  //   个人简介编辑（基础模式纯文本，高级模式 HTML + CSS）
  //   用户名修改
  //   密码修改
  //   Tab 缩进偏好
  //   页面框架显示
  //   消息通知偏好
  //   重建反链（仅站长）
  //   退出登录
  //   注销账号（多重确认）

  function bindSettings() {
    const VALID_TAB_SIZES = [1, 2, 3, 4, 5, 6, 8, 10, 12];
    if (VALID_TAB_SIZES.indexOf(tabSize) === -1) tabSize = 2;

    // ---------- 头像上传 ----------

    const avatarBtn = el('usEditAvatar');
    if (avatarBtn) {
      avatarBtn.addEventListener('click', function () {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.addEventListener('change', function () {
          const file = input.files && input.files[0];
          if (!file) return;
          if (file.size > 5 * 1024 * 1024) {
            fw.ui.alert('原图不能超过 5MB');
            return;
          }
          const reader = new FileReader();
          reader.onload = function () {
            const img = new Image();
            img.onload = async function () {
              // 居中裁剪为 256×256。短边为裁剪边长。
              const size = Math.min(img.width, img.height);
              const sx = (img.width - size) / 2;
              const sy = (img.height - size) / 2;
              const canvas = document.createElement('canvas');
              canvas.width = 256;
              canvas.height = 256;
              const ctx = canvas.getContext('2d');
              ctx.drawImage(img, sx, sy, size, size, 0, 0, 256, 256);
              const dataUrl = canvas.toDataURL('image/png');

              avatarBtn.disabled = true;
              avatarBtn.textContent = '上传中…';

              try {
                const r = await fetch('/api/account/update-profile', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ avatar: dataUrl }),
                });
                const res = await r.json();

                if (r.ok) {
                  location.reload();
                  return;
                }
                await fw.ui.alert('上传失败：' + ((res && res.error) || '未知错误'), {
                  type: 'error',
                });
              } catch (e) {
                await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
              }

              avatarBtn.disabled = false;
              avatarBtn.textContent = '更改头像';
            };
            img.onerror = function () {
              fw.ui.alert('图片格式无法解析', { type: 'error' });
            };
            img.src = reader.result;
          };
          reader.readAsDataURL(file);
        });
        input.click();
      });
    }

    // ---------- 个人简介编辑 ----------
    //
    // 两种模式：
    //   基础模式  纯文本，换行自动分段为 <p>，不保留 CSS
    //   高级模式  HTML 与 CSS 原文编辑
    //
    // 初始模式由现有 bio 是否包含 HTML 标签决定。

    const bioBtn = el('usEditBio');
    const bioEditor = el('bioEditor');
    const bioSimple = el('bioSimple');
    const bioTextarea = el('bioTextarea');
    const bioAdvanced = el('bioAdvanced');
    const bioCss = el('bioCss');
    const bioHtml = el('bioHtml');
    const bioAdvancedToggle = el('bioAdvancedToggle');
    const bioCancel = el('bioCancel');
    const bioSave = el('bioSave');

    function textToHtml(text) {
      const lines = String(text || '').split(/\r?\n/);
      const out = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.trim() === '') continue;
        const escaped = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        out.push('<p>' + escaped + '</p>');
      }
      return out.join('\n');
    }

    // HTML → 纯文本。切换模式时同步。
    function htmlToText(html) {
      const tmp = document.createElement('div');
      tmp.innerHTML = String(html || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<\/div>/gi, '\n')
        .replace(/<\/li>/gi, '\n');
      return (tmp.textContent || tmp.innerText || '').replace(/\n{2,}/g, '\n').trim();
    }

    function setMode(mode) {
      if (mode === 'advanced') {
        bioHtml.value = textToHtml(bioTextarea.value);
        bioSimple.hidden = true;
        bioAdvanced.hidden = false;
        bioAdvancedToggle.textContent = '基础设置';
      } else {
        bioTextarea.value = htmlToText(bioHtml.value);
        bioAdvanced.hidden = true;
        bioSimple.hidden = false;
        bioAdvancedToggle.textContent = '高级设置';
      }
    }

    if (bioBtn && bioEditor) {
      bioBtn.addEventListener('click', function () {
        const rawBio = data.bio || '';
        const rawCss = data.bio_css || '';

        const hasHtml = /<[a-z][^>]*>/i.test(rawBio);

        bioHtml.value = rawBio;
        bioCss.value = rawCss;

        if (hasHtml) {
          bioTextarea.value = '';
          bioSimple.hidden = true;
          bioAdvanced.hidden = false;
          bioAdvancedToggle.textContent = '基础设置';
        } else {
          bioTextarea.value = rawBio;
          bioSimple.hidden = false;
          bioAdvanced.hidden = true;
          bioAdvancedToggle.textContent = '高级设置';
        }

        bioEditor.hidden = false;
        bioBtn.disabled = true;
        bioBtn.textContent = '编辑中…';

        setTimeout(function () {
          (hasHtml ? bioHtml : bioTextarea).focus();
        }, 50);
      });

      bioAdvancedToggle.addEventListener('click', function () {
        setMode(bioAdvanced.hidden ? 'advanced' : 'basic');
      });

      bioCancel.addEventListener('click', function () {
        bioEditor.hidden = true;
        bioBtn.disabled = false;
        bioBtn.textContent = '更改个人简介';
      });

      bioSave.addEventListener('click', async function () {
        let bioValue, cssValue;

        if (bioAdvanced.hidden) {
          bioValue = textToHtml(bioTextarea.value);
          cssValue = '';
        } else {
          bioValue = bioHtml.value.trim();
          cssValue = bioCss.value.trim();
        }

        if (bioValue.length > 20000) {
          await fw.ui.alert('个人简介过长（超过 20000 字符）', { type: 'warn' });
          return;
        }
        if (cssValue.length > 20000) {
          await fw.ui.alert('CSS 过长（超过 20000 字符）', { type: 'warn' });
          return;
        }

        bioSave.disabled = true;
        bioSave.textContent = '保存中…';

        try {
          const r = await fetch('/api/account/update-profile', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bio: bioValue, bio_css: cssValue }),
          });
          const res = await r.json();

          if (r.ok) {
            location.reload();
            return;
          }
          await fw.ui.alert('保存失败：' + ((res && res.error) || '未知错误'), { type: 'error' });
        } catch (e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }

        bioSave.disabled = false;
        bioSave.textContent = '保存';
      });
    }

    // ---------- 用户名与密码 ----------

    const changeUsernameBtn = el('usChangeUsername');
    if (changeUsernameBtn) {
      changeUsernameBtn.addEventListener('click', function () {
        openChangeUsernameModal();
      });
    }

    const changePasswordBtn = el('usChangePassword');
    if (changePasswordBtn) {
      changePasswordBtn.addEventListener('click', function () {
        openChangePasswordModal();
      });
    }

    // ---------- 明暗主题 ----------
    //
    // 只有明暗两档。板式（如 moonlight）优先于明暗：当前若是板式，
    // 下拉框禁用并显示"跟随板式"，不提供切换，避免把板式覆盖成
    // dark / light。
    //
    // 板式页面的 data-theme 由页面 HTML 直接写死（如
    // theme_moonlight.html 的 data-theme="moonlight"），theme-init.js
    // 遇到非 dark/light 的值时不读取 localStorage，所以板式天然优先。

    const themeSelect = el('usThemeMode');
    if (themeSelect) {
      const currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';
      const isBoard = currentTheme !== 'dark' && currentTheme !== 'light';

      if (isBoard) {
        // 板式优先：不提供明暗切换
        themeSelect.disabled = true;
        themeSelect.innerHTML = '<option value="">跟随板式</option>';
        themeSelect.value = '';
      } else {
        themeSelect.value = currentTheme;
        themeSelect.addEventListener('change', function () {
          const next = themeSelect.value;
          if (next !== 'dark' && next !== 'light') return;

          // 交给 fw.setTheme 统一处理：它会写 data-theme、存 localStorage、
          // 加 .theme-transitioning 过渡类，并通知其它模块。
          //
          // 不要在这里先 setAttribute 再派发事件——applyTheme 开头有一句
          // "若 data-theme 已等于目标值就直接 return"，先设值会让它提前
          // 返回，过渡类与后续同步全部跳过，表现为"切到暗色没反应"。
          if (window.fw && typeof window.fw.setTheme === 'function') {
            window.fw.setTheme(next);
          } else {
            // 兜底：fw 未就绪时至少把主题切过去
            document.documentElement.setAttribute('data-theme', next);
            try {
              localStorage.setItem('theme', next);
            } catch (e) {}
            window.dispatchEvent(new CustomEvent('fw-theme-change', { detail: { theme: next } }));
          }

          themeSelect.blur();
          if (window.fw && fw.ui && fw.ui.toast) {
            fw.ui.toast(next === 'light' ? '已切换到亮色' : '已切换到暗色');
          }
        });
      }
    }

    // ---------- 邮箱管理 ----------
    //
    // 两层弹窗：
    //   1) 「查看」→ 列出该账号已绑定的全部邮箱，一行一个，左下角「添加邮箱」
    //   2) 「添加邮箱」→ 叠在上面，输入邮箱 + 验证码，底部只有「确认」
    //
    // 数据来自 /api/account/user-emails（GET 列表、POST 绑定、DELETE 解绑）。

    const emOpenBtn = el('usOpenEmails');
    const emListModal = el('usEmailsModal');
    const emListEl = el('usEmailList');
    const emAddBtn = el('usAddEmail');
    const emAddModal = el('usAddEmailModal');
    const emInput = el('usBindEmail');
    const emCodeInput = el('usBindCode');
    const emSendBtn = el('usSendBindCode');
    const emSubmitBtn = el('usBindEmailSubmit');
    const emMsg = el('usBindEmailMsg');

    // 添加邮箱表单的实时可用性校验
    if (emInput && window.fw.emailCheck) {
      window.fw.emailCheck.attach(emInput);
    }

    function setEmMsg(text, color) {
      if (!emMsg) return;
      emMsg.textContent = text;
      emMsg.style.color = color || 'var(--text-muted)';
    }

    function renderEmailList(list) {
      if (!emListEl) return;
      if (!list || !list.length) {
        emListEl.innerHTML = '<div class="em-empty">还没有绑定任何邮箱</div>';
        return;
      }
      emListEl.innerHTML = list
        .map(function (x) {
          const tag = x.isPrimary ? '<span class="em-primary-tag">主邮箱</span>' : '';
          return (
            '<div class="em-item">' +
            '<span class="em-item-addr">' +
            window.fw.esc(x.email) +
            '</span>' +
            tag +
            '</div>'
          );
        })
        .join('');
    }

    async function loadEmails() {
      try {
        const r = await fetch('/api/account/user-emails', { credentials: 'same-origin' });
        const res = await r.json();
        if (r.ok && res.emails) {
          renderEmailList(res.emails);
        } else {
          renderEmailList([]);
        }
      } catch (e) {
        renderEmailList([]);
      }
    }

    if (emOpenBtn && emListModal) {
      emOpenBtn.addEventListener('click', function () {
        emListModal.hidden = false;
        renderEmailList([]);
        loadEmails();
      });

      // 点遮罩关闭列表弹窗（若添加弹窗开着则先关它）
      emListModal.addEventListener('click', function (e) {
        if (e.target !== emListModal) return;
        if (emAddModal && !emAddModal.hidden) {
          emAddModal.hidden = true;
          return;
        }
        emListModal.hidden = true;
      });
    }

    if (emAddBtn && emAddModal) {
      emAddBtn.addEventListener('click', function () {
        emAddModal.hidden = false;
        setEmMsg('');
        if (emInput) emInput.value = '';
        if (emCodeInput) emCodeInput.value = '';
        if (emInput) emInput.focus();
      });

      emAddModal.addEventListener('click', function (e) {
        if (e.target === emAddModal) emAddModal.hidden = true;
      });
    }

    // 获取验证码
    if (emSendBtn && emInput) {
      let emCountdown = 0;
      emSendBtn.addEventListener('click', async function () {
        const email = emInput.value.trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          setEmMsg('请输入正确的邮箱地址', '#e05050');
          return;
        }
        emSendBtn.disabled = true;
        setEmMsg('发送中…');
        try {
          const r = await fetch('/api/account/send-email-code', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: email, purpose: 'bind' }),
          });
          const res = await r.json();
          if (r.ok && res.success) {
            setEmMsg('验证码已发送，请查收邮件（含垃圾箱）', '#50c878');
            emCountdown = 60;
            emSendBtn.textContent = emCountdown + 's';
            const timer = setInterval(function () {
              emCountdown--;
              if (emCountdown <= 0) {
                clearInterval(timer);
                emSendBtn.disabled = false;
                emSendBtn.textContent = '获取验证码';
              } else {
                emSendBtn.textContent = emCountdown + 's';
              }
            }, 1000);
          } else {
            setEmMsg((res && res.error) || '发送失败', '#e05050');
            emSendBtn.disabled = false;
          }
        } catch (e) {
          setEmMsg('网络错误：' + e.message, '#e05050');
          emSendBtn.disabled = false;
        }
      });
    }

    // 确认绑定
    if (emSubmitBtn && emInput && emCodeInput) {
      emSubmitBtn.addEventListener('click', async function () {
        const email = emInput.value.trim();
        const code = emCodeInput.value.trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          setEmMsg('请输入正确的邮箱地址', '#e05050');
          return;
        }
        if (!/^\d{6}$/.test(code)) {
          setEmMsg('请输入 6 位验证码', '#e05050');
          return;
        }
        emSubmitBtn.disabled = true;
        setEmMsg('绑定中…');
        try {
          const r = await fetch('/api/account/bind-email', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: email, code: code }),
          });
          const res = await r.json();
          if (r.ok && res.success) {
            setEmMsg('绑定成功', '#50c878');
            // 关掉添加弹窗，刷新列表
            if (emAddModal) emAddModal.hidden = true;
            if (res.emails) renderEmailList(res.emails);
            else loadEmails();
            // 同步顶部的「已绑定邮箱」状态与未绑定提示
            if (window.fw && fw.refreshUser) fw.refreshUser();
          } else {
            setEmMsg((res && res.error) || '绑定失败', '#e05050');
          }
        } catch (e) {
          setEmMsg('网络错误：' + e.message, '#e05050');
        } finally {
          emSubmitBtn.disabled = false;
        }
      });
    }

    // ---------- 自定义颜色主题（实验性） ----------
    //
    // 交互模型：没有"启用/关闭"状态，只有一个「更改」按钮。
    // 点开是类弹窗，含三视图切换 + 十六进制 + 对比色块 + 上色强度 +
    // 应用 / 取消 / 恢复默认。
    //
    // 持久化：只有点「应用」才写入 localStorage（enabled:true），
    // 「取消」回滚到打开弹窗时的状态，「恢复默认」清除设置。
    // 拖动取色器时实时预览，但不落盘，取消即可还原。

    const ccOpen = el('usCustomColorOpen');
    const ccModal = el('usCustomColorModal');
    const ccRoot = el('usColorPickerRoot');
    const ccHex = el('usCcHex');
    const ccOld = el('usCcOld');
    const ccNew = el('usCcNew');
    const ccMix = el('usCcMix');
    const ccMixVal = el('usCcMixVal');
    const ccApply = el('usCcApply');
    const ccCancel = el('usCcCancel');
    const ccReset = el('usCcReset');

    let ccPicker = null;
    // 打开弹窗时的快照，用于「取消」回滚
    let ccSnapshot = null;

    function readSavedColor() {
      try {
        const raw = localStorage.getItem('fw-custom-accent');
        if (!raw) return null;
        const obj = JSON.parse(raw);
        if (!obj || !obj.hex) return null;
        return obj;
      } catch (e) {
        return null;
      }
    }

    function syncHexRow(hex, mixPct) {
      if (ccHex) ccHex.value = hex.replace('#', '');
      if (ccNew) ccNew.style.background = hex;
      if (ccMix) ccMix.value = mixPct;
      if (ccMixVal) ccMixVal.textContent = mixPct + '%';
    }

    if (ccOpen && ccModal && ccRoot && window.fw.createColorPicker) {
      const saved = readSavedColor();

      // 「原来的颜色」色块：始终显示当前主题的正文色，作为对比基准
      if (ccOld) {
        const base =
          getComputedStyle(document.documentElement).getPropertyValue('--bg-card').trim() ||
          '#1a1a1a';
        ccOld.style.background = base;
      }

      ccPicker = window.fw.createColorPicker(ccRoot, {
        onChange: function (hex, mix) {
          // 实时预览：立刻套用，但不写 localStorage。
          // 「取消」时用快照还原。
          if (window.fw.customColor) window.fw.customColor.apply(hex, mix, true);
          syncHexRow(hex, Math.round(mix * 100));
        },
      });

      // 顶部三个视图标签
      const tabs = document.querySelectorAll('.cc-tab');
      function activateTab(view) {
        for (let i = 0; i < tabs.length; i++) {
          tabs[i].classList.toggle('active', tabs[i].getAttribute('data-view') === view);
        }
        if (ccPicker) ccPicker.setView(view);
      }
      for (let i = 0; i < tabs.length; i++) {
        tabs[i].addEventListener('click', function () {
          activateTab(tabs[i].getAttribute('data-view'));
        });
      }
      activateTab('wheel'); // 默认圆形色盘

      // 十六进制输入
      if (ccHex) {
        ccHex.addEventListener('input', function () {
          const v = ccHex.value.replace(/[^\da-fA-F]/g, '').slice(0, 6);
          if (v !== ccHex.value) ccHex.value = v;
        });
        ccHex.addEventListener('change', function () {
          const v = ccHex.value.trim();
          if (/^[0-9a-fA-F]{6}$/.test(v)) {
            const c = ccPicker.getColor();
            ccPicker.setColor('#' + v, c.mix);
          } else {
            // 非法值：还原成当前色
            const c = ccPicker.getColor();
            ccHex.value = c.hex.replace('#', '');
          }
        });
      }

      // 上色强度
      if (ccMix) {
        ccMix.addEventListener('input', function () {
          const pct = Number(ccMix.value);
          if (ccMixVal) ccMixVal.textContent = pct + '%';
          const c = ccPicker.getColor();
          ccPicker.setMix(pct / 100);
          if (window.fw.customColor) window.fw.customColor.apply(c.hex, pct / 100, true);
        });
      }

      // 打开弹窗
      ccOpen.addEventListener('click', function () {
        const cur = readSavedColor();
        ccSnapshot = cur ? { hex: cur.hex, mix: cur.mix } : { hex: '#c05050', mix: 0.6 };

        const startHex = cur ? cur.hex : '#c05050';
        const startMix = cur && typeof cur.mix === 'number' ? cur.mix : 0.6;
        ccPicker.setColor(startHex, startMix);
        syncHexRow(startHex, Math.round(startMix * 100));
        activateTab('wheel');

        ccModal.hidden = false;
      });

      function closeModal() {
        ccModal.hidden = true;
      }

      // 应用：写入 localStorage 并关窗
      if (ccApply) {
        ccApply.addEventListener('click', function () {
          const c = ccPicker.getColor();
          if (window.fw.customColor && window.fw.customColor.apply(c.hex, c.mix)) {
            window.fw.customColor.setEnabled(true, c.hex, c.mix);
            closeModal();
            fw.ui.alert('已应用自定义颜色。', { type: 'success' });
          } else {
            fw.ui.alert('应用失败。板式主题自带配色，无法叠加自定义颜色。', { type: 'error' });
          }
        });
      }

      // 取消：回滚到打开时的状态
      if (ccCancel) {
        ccCancel.addEventListener('click', function () {
          if (window.fw.customColor) {
            const restored = readSavedColor();
            if (restored && restored.enabled === true) {
              window.fw.customColor.apply(restored.hex, restored.mix, true);
            } else {
              window.fw.customColor.reset();
            }
          }
          closeModal();
        });
      }

      // 恢复默认：清除设置
      if (ccReset) {
        ccReset.addEventListener('click', function () {
          if (window.fw.customColor) window.fw.customColor.reset();
          ccPicker.setColor('#c05050', 0.6);
          syncHexRow('#c05050', 60);
          closeModal();
          fw.ui.alert('已恢复默认配色。', { type: 'success' });
        });
      }

      // 点遮罩关闭（等同取消）
      ccModal.addEventListener('click', function (e) {
        if (e.target === ccModal) {
          if (ccCancel) ccCancel.click();
        }
      });

      // Esc 关闭
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && !ccModal.hidden) {
          if (ccCancel) ccCancel.click();
        }
      });
    }

    // ---------- 样式插件选择 ----------
    //
    // 列出「下载中心里已启用的 CSS 插件」，选中即应用。
    //
    // 数据流：
    //   1. /api/downloads/enabled-css 拿列表（只含已启用 + 主文件是 .css）
    //   2. 填充 <select>，选中项来自当前用户的 stylePluginId
    //   3. 用户改动 → POST /api/account/update-preferences { stylePluginId }
    //   4. 成功后立即把对应 <link> 换掉（不刷新页面）

    (function bindStylePlugin() {
      const sel = el('usStylePlugin');
      if (!sel) return;

      // 记录当前已插入的样式插件 link，切换时要摘掉旧的
      let currentLink = null;

      function findLink(pluginId) {
        return document.querySelector('link[data-plugin-id="' + pluginId + '"]');
      }

      /** 把某个插件的样式应用上去；传空串则恢复默认。 */
      function applyStyle(pluginId, url) {
        // 摘掉上一个（如果和新的不是同一个）
        if (currentLink && currentLink.parentNode) {
          const oldId = currentLink.getAttribute('data-plugin-id');
          if (String(oldId) !== String(pluginId)) {
            currentLink.remove();
          }
        }

        if (!pluginId) {
          currentLink = null;
          return;
        }

        // 插件原本没启用时，plugins.js 没插过它 —— 这里补一次。
        // 已插过的直接复用，避免同一文件请求两次。
        let link = findLink(pluginId);
        if (!link && url) {
          link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = url;
          link.setAttribute('data-plugin-id', pluginId);
          document.head.appendChild(link);
        }
        if (link) link.setAttribute('data-style-active', '1');

        // 其他插件的 active 标记清掉
        document.querySelectorAll('link[data-style-active]').forEach(function (l) {
          if (l !== link) l.removeAttribute('data-style-active');
        });

        currentLink = link || null;
      }

      // 异步拉列表
      fetch('/api/downloads/enabled-css', { credentials: 'same-origin' })
        .then(function (r) {
          return r.json();
        })
        .then(function (data) {
          const plugins = (data && data.plugins) || [];

          // 记住每个 id 对应的地址，切换时要用
          const urlById = {};

          plugins.forEach(function (p) {
            const opt = document.createElement('option');
            opt.value = p.id;
            // 只显示插件名 —— 用户认的是名字，不是 id
            opt.textContent = p.name || p.id;
            sel.appendChild(opt);
            urlById[p.id] = p.url;
          });

          // 如果列表为空，把默认项改成更明确的提示
          if (!plugins.length) {
            sel.options[0].textContent = '（没有已启用的样式插件）';
            sel.disabled = true;
            return;
          }

          sel.disabled = false;

          // 回填当前选择
          const saved = (window.fw && window.fw.stylePluginId) || '';
          if (saved && urlById[saved]) {
            sel.value = saved;
          } else {
            sel.value = '';
          }

          // 初次同步：如果用户选过某个插件，确保它被标记为 active
          if (saved && urlById[saved]) {
            currentLink = findLink(saved);
            if (currentLink) currentLink.setAttribute('data-style-active', '1');
          }

          sel.addEventListener('change', async function () {
            const newId = String(sel.value || '');
            const oldId = (window.fw && window.fw.stylePluginId) || '';
            sel.disabled = true;

            try {
              const r = await fetch('/api/account/update-preferences', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stylePluginId: newId }),
              });
              const res = await r.json();

              if (r.ok && res.success) {
                if (window.fw) window.fw.stylePluginId = newId;
                applyStyle(newId, urlById[newId]);

                const name = newId
                  ? (sel.options[sel.selectedIndex] || {}).textContent || newId
                  : '';
                if (fw.ui && fw.ui.toast) {
                  fw.ui.toast(name ? '已应用样式：' + name : '已恢复默认样式', {
                    type: 'success',
                  });
                }
              } else {
                sel.value = oldId;
                fw.ui.alert('保存失败：' + ((res && res.error) || '未知错误'), {
                  type: 'error',
                });
              }
            } catch (e) {
              sel.value = oldId;
              fw.ui.alert('网络错误：' + e.message, { type: 'error' });
            } finally {
              sel.disabled = false;
            }
          });
        })
        .catch(function (e) {
          sel.options[0].textContent = '（样式列表加载失败）';
          sel.disabled = true;
          console.warn('[style-plugin] 加载失败', e);
        });
    })();

    // ---------- Tab 缩进偏好 ----------

    const tabSizeSelect = el('usTabSize');
    if (tabSizeSelect) {
      tabSizeSelect.value = String(tabSize);
      tabSizeSelect.addEventListener('change', async function () {
        const newSize = Number(tabSizeSelect.value);
        const oldValue = tabSize;
        tabSizeSelect.disabled = true;

        try {
          const r = await fetch('/api/account/update-preferences', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tabSize: newSize }),
          });
          const res = await r.json();

          if (r.ok && res.success) {
            tabSize = newSize;
            if (window.fw.getCurrentUser && window.fw.getCurrentUser()) {
              window.fw.getCurrentUser().tab_size = tabSize;
            }
          } else {
            tabSizeSelect.value = String(oldValue);
            fw.ui.alert('保存失败：' + ((res && res.error) || '未知错误'), { type: 'error' });
          }
        } catch (e) {
          tabSizeSelect.value = String(oldValue);
          fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        } finally {
          tabSizeSelect.disabled = false;
        }
      });
    }

    // ---------- 页面框架显示 ----------
    //
    // 该设置已移除。编辑器始终按「显示框架」工作（加载完整 HTML），
    // 与原先的默认值一致，因此这里只保留数据字段，不再有 UI。
    //
    // 历史数据里如果有 show_frame = 0，现在会被忽略——不再有只编辑
    // 区段的模式。

    // ---------- 消息通知偏好 ----------
    //
    // 关闭某类型通知后，该类型消息仍会写入消息列表，但未读数不计入。

    function bindNotifySelect(id, key, payloadKey) {
      const selectEl = el(id);
      if (!selectEl) return;
      selectEl.value = data[key] ? '1' : '0';

      selectEl.addEventListener('change', async function () {
        const newVal = selectEl.value === '1';
        const oldVal = selectEl.value;
        selectEl.disabled = true;

        const payload = {};
        payload[payloadKey] = newVal;

        try {
          const r = await fetch('/api/account/update-preferences', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const res = await r.json();

          if (r.ok && res.success) {
            data[key] = newVal;
          } else {
            selectEl.value = oldVal;
            fw.ui.alert('保存失败：' + ((res && res.error) || '未知错误'), { type: 'error' });
          }
        } catch (e) {
          selectEl.value = oldVal;
          fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        } finally {
          selectEl.disabled = false;
        }
      });
    }

    bindNotifySelect('usNotifyLike', 'notifyLike', 'notifyLike');
    bindNotifySelect('usNotifyReply', 'notifyReply', 'notifyReply');
    bindNotifySelect('usNotifyMention', 'notifyMention', 'notifyMention');

    // ---------- 重建反链（仅站长） ----------
    //
    // 用于修复手动修改 GitHub 上的 HTML 后反链未更新的问题。

    const rebuildBtn = el('usRebuildBacklinks');
    if (rebuildBtn) {
      rebuildBtn.addEventListener('click', async function () {
        const ok = await fw.ui.confirm(
          '重建反链会扫描所有页面 HTML，可能需要几秒到几十秒。\n\n' +
            '用于修复：手动改 GitHub 上的 HTML 后反链没更新。\n\n' +
            '确定继续？',
          { title: '重建反链', type: 'warn' },
        );
        if (!ok) return;

        rebuildBtn.disabled = true;
        const oldText = rebuildBtn.textContent;
        rebuildBtn.textContent = '重建中…';

        try {
          const r = await fetch('/api/ops/rebuild', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'backlinks' }),
          });
          const res = await r.json();
          if (r.ok && res.success) {
            await fw.ui.alert(
              '反链重建完成。\n\n' +
                '扫描页面：' +
                (res.pageCount || 0) +
                ' 个\n' +
                '目标页面：' +
                (res.targetCount || 0) +
                ' 个',
              { type: 'success' },
            );
          } else {
            await fw.ui.alert('重建失败：' + ((res && res.error) || '未知错误'), { type: 'error' });
          }
        } catch (e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        } finally {
          rebuildBtn.disabled = false;
          rebuildBtn.textContent = oldText;
        }
      });
    }

    // ---------- 退出登录 ----------

    const logoutBtn = el('usLogout');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async function () {
        if (!(await fw.ui.confirm('确定退出登录？', { type: 'warn' }))) return;
        try {
          await fetch('/api/account/logout', { method: 'POST', credentials: 'same-origin' });
          location.href = '/';
        } catch (e) {
          fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }
      });
    }

    // ---------- 注销账号 ----------
    //
    // 五重确认：一次警告、一次用户名输入、一次密码输入。
    // 密码输入完成后再调用接口。

    const deleteAccountBtn = el('usDeleteAccount');
    if (deleteAccountBtn) {
      deleteAccountBtn.addEventListener('click', async function () {
        if (
          !(await fw.ui.confirm('你的账号将被永久删除。此操作不可撤销。\n\n确定继续？', {
            title: '注销账号',
            type: 'danger',
          }))
        )
          return;

        const usernameInput = await fw.ui.prompt('请输入你的用户名以确认：\n\n    ' + username, {
          title: '第二次确认',
          type: 'warn',
          placeholder: username,
          validate: function (v) {
            if (String(v).trim() !== username) return '用户名不匹配';
            return null;
          },
        });
        if (usernameInput === null) return;

        const password = await fw.ui.prompt('请输入你的账号密码：', {
          title: '最后一步',
          type: 'danger',
          password: true,
        });
        if (password === null) return;
        if (!password) {
          await fw.ui.alert('密码不能为空，已取消。', { type: 'warn' });
          return;
        }

        deleteAccountBtn.disabled = true;
        deleteAccountBtn.textContent = '注销中…';

        try {
          const r = await fetch('/api/account/delete-account', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: password }),
          });
          const res = await r.json();

          if (r.ok) {
            await fw.ui.alert('账号已注销。\n\n即将返回主页。', { type: 'success' });
            setTimeout(function () {
              location.href = '/';
            }, 1500);
            return;
          }
          await fw.ui.alert('注销失败：' + ((res && res.error) || '未知错误'), { type: 'error' });
        } catch (e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }

        deleteAccountBtn.disabled = false;
        deleteAccountBtn.textContent = '注销账号';
      });
    }

    // ============================================================
    // 输入型模态框工厂
    // ============================================================
    //
    // opts.fields     [{ id, type, placeholder, autocomplete }]
    // opts.validate   (values) => string | null
    // opts.onSubmit   async (values, { submitBtn, close, errEl }) => void
    //
    // 输入框回车提交。校验失败时在错误区显示信息，不关闭弹窗。
    // 提交按钮在 onSubmit 执行期间禁用。

    function createInputModal(opts) {
      const old = document.getElementById(opts.id);
      if (old) old.parentNode.removeChild(old);

      const fieldsHtml = opts.fields
        .map(function (f) {
          return `<div class="ui-modal-input-wrap">
          <input type="${f.type || 'text'}" class="ui-modal-input" id="${f.id}" placeholder="${f.placeholder || ''}" autocomplete="${f.autocomplete || 'off'}">
        </div>`;
        })
        .join('');

      const overlay = document.createElement('div');
      overlay.className = 'ui-modal';
      overlay.id = opts.id;
      overlay.innerHTML = `
        <div class="ui-modal-box">
          <div class="ui-modal-title">${opts.title}</div>
          ${opts.message ? '<div class="ui-modal-message">' + opts.message + '</div>' : ''}
          ${fieldsHtml}
          <div class="ui-modal-error" id="${opts.id}-error"></div>
          <div class="ui-modal-actions">
            <button type="button" class="ui-modal-btn" id="${opts.id}-cancel">取消</button>
            <button type="button" class="ui-modal-btn primary" id="${opts.id}-submit">${opts.submitLabel || '确认'}</button>
          </div>
        </div>`;

      document.body.appendChild(overlay);
      requestAnimationFrame(function () {
        overlay.classList.add('show');
      });

      const errEl = overlay.querySelector('#' + opts.id + '-error');
      const cancelBtn = overlay.querySelector('#' + opts.id + '-cancel');
      const submitBtn = overlay.querySelector('#' + opts.id + '-submit');
      const inputs = opts.fields.map(function (f) {
        return overlay.querySelector('#' + f.id);
      });

      setTimeout(function () {
        inputs[0].focus();
      }, 60);

      function close() {
        overlay.classList.remove('show');
        setTimeout(function () {
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        }, 200);
      }

      cancelBtn.addEventListener('click', close);
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) close();
      });

      submitBtn.addEventListener('click', async function () {
        const values = {};
        opts.fields.forEach(function (f, i) {
          values[f.id] = inputs[i].value;
        });

        const err = opts.validate ? opts.validate(values) : null;
        if (err) {
          errEl.textContent = err;
          return;
        }

        submitBtn.disabled = true;
        const oldText = submitBtn.textContent;
        submitBtn.textContent = opts.submittingLabel || '处理中…';
        errEl.textContent = '';

        try {
          await opts.onSubmit(values, { submitBtn, close, errEl });
        } catch (e) {
          // 调用方未捕获异常时在此显示，避免静默丢失
          if (errEl) errEl.textContent = '出错了：' + ((e && e.message) || e);
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = oldText;
        }
      });

      inputs.forEach(function (inp) {
        inp.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') submitBtn.click();
        });
        inp.addEventListener('input', function () {
          errEl.textContent = '';
        });
      });
    }

    function openChangeUsernameModal() {
      createInputModal({
        id: 'changeUsernameModal',
        title: '更改用户名',
        message: '改用户名会同步更新你发布的所有页面、草稿和评论中的署名。<br>此操作无法撤销。',
        submitLabel: '确认更改',
        submittingLabel: '更改中…',
        fields: [
          { id: 'cuNew', type: 'text', placeholder: '新用户名（3-20 字符）', autocomplete: 'off' },
          {
            id: 'cuPwd',
            type: 'password',
            placeholder: '当前密码',
            autocomplete: 'current-password',
          },
        ],
        validate: function (v) {
          if (!v.cuNew.trim()) return '请填写新用户名';
          if (!v.cuPwd) return '请输入密码';
          if (v.cuNew.trim() === username) return '新用户名和当前用户名相同';
          return null;
        },
        onSubmit: async function (v, { close, errEl }) {
          try {
            const r = await fetch('/api/account/change-username', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ newUsername: v.cuNew.trim(), password: v.cuPwd }),
            });
            const res = await r.json();

            if (r.ok && res.success) {
              close();
              // 主页地址是 /users/<uid>，改用户名不影响 URL，无需跳转，
              // 原地刷新即可看到新名字。
              await fw.ui.alert('用户名已改为「' + res.username + '」', {
                type: 'success',
              });
              location.reload();
              return;
            }
            errEl.textContent = (res && res.error) || '更改失败';
          } catch (e) {
            errEl.textContent = '网络错误：' + e.message;
          }
        },
      });
    }

    function openChangePasswordModal() {
      createInputModal({
        id: 'changePasswordModal',
        title: '更改密码',
        submitLabel: '确认更改',
        submittingLabel: '更改中…',
        fields: [
          {
            id: 'cpOld',
            type: 'password',
            placeholder: '当前密码',
            autocomplete: 'current-password',
          },
          {
            id: 'cpNew',
            type: 'password',
            placeholder: '新密码（至少 8 位）',
            autocomplete: 'new-password',
          },
          {
            id: 'cpConfirm',
            type: 'password',
            placeholder: '再次输入新密码',
            autocomplete: 'new-password',
          },
        ],
        validate: function (v) {
          if (!v.cpOld) return '请输入当前密码';
          if (!v.cpNew) return '请输入新密码';
          if (v.cpNew.length < 8) return '密码至少需要 8 位';
          if (v.cpNew !== v.cpConfirm) return '两次输入的新密码不一致';
          if (v.cpNew === v.cpOld) return '新密码不能和旧密码相同';
          return null;
        },
        onSubmit: async function (v, { close, errEl }) {
          try {
            const r = await fetch('/api/account/change-password', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ oldPassword: v.cpOld, newPassword: v.cpNew }),
            });
            const res = await r.json();

            if (r.ok && res.success) {
              close();
              await fw.ui.alert('密码已更改。', { type: 'success' });
              return;
            }
            errEl.textContent = (res && res.error) || '更改失败';
          } catch (e) {
            errEl.textContent = '网络错误：' + e.message;
          }
        },
      });
    }
  }

  // ============================================================
  // 管理面板
  // ============================================================
  //
  // 管理员 / 站长查看他人时可用。按角色显示不同操作：
  //   管理员与站长    警告、禁言、封禁
  //   仅站长          任命 / 撤销管理员、信任 / 取消信任、接替站长

  function bindAdmin() {
    // ---------- 警告弹窗 ----------
    //
    // 三档：提醒、警告、严重警告。提醒不计入累计，警告计 1 次，
    // 严重警告计 2 次。

    if (!document.getElementById('warnModal')) {
      const warnModalHtml = `
        <div class="auth-modal" id="warnModal" hidden>
          <div class="auth-box">
            <h3>警告</h3>
            <p class="punish-hint">选择警告类型</p>
            <div class="warn-levels" id="warnLevels">
              <label class="warn-option">
                <input type="radio" name="warnLevel" value="remind">
                <span class="warn-option-title">提醒</span>
                <span class="warn-option-desc">不记录、不影响账号。只是提示</span>
              </label>
              <label class="warn-option">
                <input type="radio" name="warnLevel" value="warn">
                <span class="warn-option-title">警告</span>
                <span class="warn-option-desc">正式处分。会通知用户并记录档案</span>
              </label>
              <label class="warn-option">
                <input type="radio" name="warnLevel" value="severe_warn">
                <span class="warn-option-title">严重警告</span>
                <span class="warn-option-desc">比警告更重。用于情节较重或屡教不改</span>
              </label>
            </div>
            <div class="auth-row">
              <textarea id="warnReason" class="warn-reason" placeholder="原因（可选）" maxlength="500"></textarea>
            </div>
            <div class="auth-error" id="warnError"></div>
            <div class="auth-actions">
              <button type="button" class="acc-btn" id="warnCancel">取消</button>
              <button type="button" class="acc-btn primary" id="warnSubmit">发送</button>
            </div>
          </div>
        </div>`;
      document.body.insertAdjacentHTML('beforeend', warnModalHtml);
    }

    const warnModal = document.getElementById('warnModal');
    const warnReason = document.getElementById('warnReason');
    const warnError = document.getElementById('warnError');
    const warnCancel = document.getElementById('warnCancel');
    const warnSubmit = document.getElementById('warnSubmit');

    function openWarnModal() {
      warnReason.value = '';
      warnError.textContent = '';
      const radios = warnModal.querySelectorAll('input[name="warnLevel"]');
      for (let i = 0; i < radios.length; i++) {
        radios[i].checked = false;
        radios[i].parentNode.classList.remove('checked');
      }
      warnModal.hidden = false;
    }
    function closeWarnModal() {
      warnModal.hidden = true;
    }

    warnCancel.addEventListener('click', closeWarnModal);
    warnModal.addEventListener('click', function (e) {
      if (e.target === warnModal) closeWarnModal();
    });

    warnModal.querySelectorAll('.warn-option').forEach(function (label) {
      label.addEventListener('click', function () {
        warnModal.querySelectorAll('.warn-option').forEach(function (l) {
          l.classList.remove('checked');
        });
        label.classList.add('checked');
      });
    });

    warnSubmit.addEventListener('click', async function () {
      const checked = warnModal.querySelector('input[name="warnLevel"]:checked');
      if (!checked) {
        warnError.textContent = '请选择警告类型';
        return;
      }

      warnSubmit.disabled = true;
      warnSubmit.textContent = '发送中…';
      warnError.textContent = '';

      try {
        const r = await fetch('/api/moderation/warn-user', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetId: targetUserId,
            level: checked.value,
            reason: warnReason.value.trim(),
          }),
        });
        const res = await r.json();
        if (r.ok && res.success) {
          closeWarnModal();
          await fw.ui.alert('已发送：' + res.levelLabel, { type: 'success' });
          location.reload();
          return;
        }
        warnError.textContent = (res && res.error) || '发送失败';
      } catch (e) {
        warnError.textContent = '网络错误：' + e.message;
      } finally {
        warnSubmit.disabled = false;
        warnSubmit.textContent = '发送';
      }
    });

    // ---------- 禁言 / 封禁弹窗 ----------
    //
    // 时长选项：1 小时、6 小时、1 天、3 天、7 天。
    // 永久封禁仅站长可见，且仅对封禁操作生效。

    if (!document.getElementById('punishModal')) {
      const modalHtml = `
        <div class="auth-modal" id="punishModal" hidden>
          <div class="auth-box">
            <h3 id="punishTitle">禁言</h3>
            <p class="punish-hint">选择时长（最多 7 天）</p>
            <div class="punish-durations">
              <button type="button" class="acc-btn" data-ms="3600000">1 小时</button>
              <button type="button" class="acc-btn" data-ms="21600000">6 小时</button>
              <button type="button" class="acc-btn" data-ms="86400000">1 天</button>
              <button type="button" class="acc-btn" data-ms="259200000">3 天</button>
              <button type="button" class="acc-btn" data-ms="604800000">7 天</button>
              <button type="button" class="acc-btn danger" data-ms="permanent" id="punishPermanent" hidden>永久封禁</button>
            </div>
            <div class="auth-actions">
              <button type="button" class="acc-btn" id="punishCancel">取消</button>
            </div>
          </div>
        </div>`;
      document.body.insertAdjacentHTML('beforeend', modalHtml);
    }

    const punishModal = document.getElementById('punishModal');
    const punishTitle = document.getElementById('punishTitle');
    const punishCancel = document.getElementById('punishCancel');
    let pendingPunish = null;

    function openPunishModal(btn, action) {
      pendingPunish = { btn: btn, action: action };
      punishTitle.textContent = action === 'mute' ? '禁言' : '封禁';

      // 永久封禁按钮仅站长可见，且仅对封禁操作显示
      const permBtn = document.getElementById('punishPermanent');
      if (permBtn) {
        const cu = fw.getCurrentUser && fw.getCurrentUser();
        const isOwner = !!(cu && cu.is_owner === true);
        permBtn.hidden = !(isOwner && action === 'ban');
      }

      punishModal.hidden = false;
    }
    function closePunishModal() {
      punishModal.hidden = true;
      pendingPunish = null;
    }

    punishCancel.addEventListener('click', closePunishModal);
    punishModal.addEventListener('click', function (e) {
      if (e.target === punishModal) closePunishModal();
    });
    punishModal.querySelectorAll('.punish-durations button').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!pendingPunish) return;
        const raw = b.getAttribute('data-ms');
        const p = pendingPunish;
        closePunishModal();

        if (raw === 'permanent') {
          // 永久封禁需双重确认
          if (
            !confirm(
              '永久封禁将无限期关闭该用户的所有写操作。\n\n只能通过站内申诉或邮件联系站长解除。\n\n确定继续？',
            )
          )
            return;
          if (!confirm('最后确认：真的要对这个用户执行永久封禁吗？')) return;
          submitPunishment(p.btn, p.action, 0, true);
        } else {
          submitPunishment(p.btn, p.action, Number(raw), false);
        }
      });
    });

    async function submitPunishment(btn, action, durationMs, permanent) {
      btn.disabled = true;
      const oldText = btn.textContent;
      btn.textContent = '处理中…';

      try {
        const r = await fetch('/api/moderation/punish-user', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetId: targetUserId,
            action: action,
            durationMs: durationMs || 0,
            permanent: permanent === true,
          }),
        });
        const res = await r.json();

        if (r.ok && res.success) {
          if (res.applied) {
            const label = res.permanent
              ? '永久封禁'
              : {
                  mute: '禁言',
                  ban: '封禁',
                  unmute: '解除禁言',
                  unban: '解除封禁',
                }[action] || action;
            await fw.ui.alert('已执行：' + label + '\n\n页面将刷新。', { type: 'success' });
            location.reload();
            return;
          }
          await fw.ui.alert(res.message || '已记录你的同意', { type: 'info' });
        } else {
          await fw.ui.alert('失败：' + ((res && res.error) || '未知错误'), { type: 'error' });
        }
      } catch (e) {
        await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
      }

      btn.disabled = false;
      btn.textContent = oldText;
    }

    // ---------- 警告记录 ----------
    //
    // 展示最近 5 条警告。仅站长可撤销未撤销的警告。

    const warnBtn = el('uaWarn');
    if (warnBtn) {
      warnBtn.addEventListener('click', function () {
        openWarnModal();
      });
    }

    (async function loadWarnHistory() {
      const box = el('uaWarnHistory');
      const list = el('uaWarnHistoryList');
      if (!box || !list) return;

      try {
        const r = await fetch('/api/moderation/warn-list?userId=' + targetUserId, {
          credentials: 'same-origin',
        });
        const data = await r.json();
        if (!r.ok || !data) return;

        const stats = data.stats || {};
        const warnings = data.warnings || [];
        const total = stats.total || 0;

        if (total === 0 && warnings.length === 0) return;

        box.hidden = false;

        const parts = [];
        if (stats.remind) parts.push('提醒 ' + stats.remind);
        if (stats.warn) parts.push('警告 ' + stats.warn);
        if (stats.severeWarn) parts.push('严重警告 ' + stats.severeWarn);

        let html =
          '<div class="user-warn-summary">' +
          (parts.length ? parts.join(' · ') : '无未撤销处分') +
          '</div>';

        const recent = warnings.slice(0, 5);
        if (recent.length) {
          html +=
            '<ul class="user-warn-list">' +
            recent
              .map(function (w) {
                const levelLabel =
                  { remind: '提醒', warn: '警告', severe_warn: '严重警告' }[w.level] || w.level;
                const levelCls =
                  w.level === 'severe_warn' ? 'severe' : w.level === 'warn' ? 'warn' : 'remind';
                const dt = fw.util.formatTime(w.issuedAt);
                const revoked = w.revokedAt
                  ? '<span class="user-warn-revoked">（已撤销）</span>'
                  : '';
                let revokeBtn = '';
                const cu = fw.getCurrentUser && fw.getCurrentUser();
                const isOwner = cu && cu.is_owner === true;
                if (!w.revokedAt && isOwner) {
                  revokeBtn =
                    '<button type="button" class="user-warn-revoke-btn" data-id="' +
                    w.id +
                    '" title="撤销此警告">撤销</button>';
                }

                return (
                  '<li class="user-warn-item ' +
                  levelCls +
                  (w.revokedAt ? ' is-revoked' : '') +
                  '">' +
                  '<span class="user-warn-level ' +
                  levelCls +
                  '">' +
                  levelLabel +
                  '</span>' +
                  '<span class="user-warn-time">' +
                  dt +
                  '</span>' +
                  '<span class="user-warn-by">by ' +
                  fw.esc(w.issuedByName || '管理员') +
                  '</span>' +
                  revoked +
                  revokeBtn +
                  (w.reason ? '<div class="user-warn-reason">' + fw.esc(w.reason) + '</div>' : '') +
                  '</li>'
                );
              })
              .join('') +
            '</ul>';
        }

        list.innerHTML = html;

        list.querySelectorAll('.user-warn-revoke-btn').forEach(function (btn) {
          btn.addEventListener('click', async function () {
            const warnId = Number(this.getAttribute('data-id'));
            if (!warnId) return;

            const ok = await fw.ui.confirm('确定撤销这条警告吗？', { type: 'warn' });
            if (!ok) return;

            this.disabled = true;
            this.textContent = '撤销中…';

            try {
              const resp = await fetch('/api/moderation/warn-user', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'revoke', id: warnId }),
              });
              const res = await resp.json();
              if (resp.ok && res.success) {
                loadWarnHistory();
              } else {
                fw.ui.alert('撤销失败：' + ((res && res.error) || '未知错误'), { type: 'error' });
                this.disabled = false;
                this.textContent = '撤销';
              }
            } catch (e) {
              fw.ui.alert('网络错误：' + e.message, { type: 'error' });
              this.disabled = false;
              this.textContent = '撤销';
            }
          });
        });
      } catch (e) {
        // 静默
      }
    })();

    // ---------- 禁言 / 封禁切换按钮 ----------

    const muteBtn = el('uaToggleMute');
    if (muteBtn) {
      muteBtn.addEventListener('click', async function () {
        const mode = muteBtn.getAttribute('data-mode');
        if (mode === 'unmute') {
          if (!(await fw.ui.confirm('确定解除「' + username + '」的禁言？', { type: 'warn' })))
            return;
          submitPunishment(muteBtn, 'unmute', 0);
        } else {
          openPunishModal(muteBtn, 'mute');
        }
      });
    }

    const banBtn = el('uaToggleBan');
    if (banBtn) {
      banBtn.addEventListener('click', async function () {
        const mode = banBtn.getAttribute('data-mode');
        if (mode === 'unban') {
          if (!(await fw.ui.confirm('确定解除「' + username + '」的封禁？', { type: 'warn' })))
            return;
          submitPunishment(banBtn, 'unban', 0);
        } else {
          openPunishModal(banBtn, 'ban');
        }
      });
    }

    // ---------- 管理员身份切换（仅站长） ----------

    const adminToggle = el('uaToggleAdmin');
    if (adminToggle) {
      adminToggle.addEventListener('click', async function () {
        const mode = adminToggle.getAttribute('data-mode');
        const makeAdmin = mode === 'add';
        if (
          !(await fw.ui.confirm(
            makeAdmin
              ? '确定将「' + username + '」设为管理员？'
              : '确定取消「' + username + '」的管理员权限？',
            { type: 'warn' },
          ))
        )
          return;

        adminToggle.disabled = true;
        const oldText = adminToggle.textContent;
        adminToggle.textContent = '处理中…';

        try {
          const r = await fetch('/api/moderation/set-admin', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: username, admin: makeAdmin }),
          });
          const res = await r.json();

          if (r.ok) {
            await fw.ui.alert('已' + (makeAdmin ? '设为管理员' : '取消管理员') + '。', {
              type: 'success',
            });
            location.reload();
            return;
          }
          await fw.ui.alert('失败：' + ((res && res.error) || '未知错误'), { type: 'error' });
        } catch (e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }

        adminToggle.disabled = false;
        adminToggle.textContent = oldText;
      });
    }

    // ---------- 信任状态切换（仅站长） ----------
    //
    // 被信任用户修改个人简介时可绕过 HTML 与 CSS 白名单过滤。

    const trustToggle = el('uaToggleTrust');
    if (trustToggle) {
      trustToggle.addEventListener('click', async function () {
        const isCurrentlyTrusted = trustToggle.textContent.trim() === '不再信任此用户';
        const makeTrusted = !isCurrentlyTrusted;

        const ok = await fw.ui.confirm(
          makeTrusted
            ? '确定信任「' +
                username +
                '」？\n\n' +
                '该用户修改个人简介时可以绕过 HTML / CSS 白名单过滤。\n\n' +
                '只应信任你完全信赖的人。'
            : '确定取消信任「' + username + '」？',
          { title: makeTrusted ? '信任此用户' : '不再信任此用户', type: 'warn' },
        );
        if (!ok) return;

        trustToggle.disabled = true;
        const oldText = trustToggle.textContent;
        trustToggle.textContent = '处理中…';

        try {
          const r = await fetch('/api/moderation/set-trusted', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              targetId: targetUserId,
              trusted: makeTrusted,
            }),
          });
          const res = await r.json();

          if (r.ok && res.success) {
            await fw.ui.alert(
              '已' + (makeTrusted ? '信任' : '取消信任') + '「' + username + '」。',
              { type: 'success' },
            );
            location.reload();
            return;
          }
          await fw.ui.alert('失败：' + ((res && res.error) || '未知错误'), { type: 'error' });
        } catch (e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }

        trustToggle.disabled = false;
        trustToggle.textContent = oldText;
      });
    }

    // ---------- 接替站长身份（仅站长） ----------
    //
    // 五重确认：一次警告、一次用户名输入、一次口令输入、一次数字输入、
    // 一次密码输入。口令与数字的内容硬编码，用于降低误操作概率。

    const transferBtn = el('uaTransferOwner');
    if (transferBtn) {
      transferBtn.addEventListener('click', async function () {
        if (
          !(await fw.ui.confirm(
            '你正在把「站长」身份转给用户：\n\n    ' +
              username +
              '\n\n' +
              '接替后：\n' +
              '  · 对方成为新站长\n' +
              '  · 你降为「旧站长」（权限等同管理员）\n\n' +
              '此操作不可逆，确定继续？',
            { title: '接替站长身份', type: 'danger' },
          ))
        )
          return;

        if (
          !(await fw.ui.confirm(
            '真的要把站长身份转给「' +
              username +
              '」？\n\n' +
              '请认真考虑：接替后你无法通过任何界面把身份拿回来。',
            { title: '再次确认', type: 'danger' },
          ))
        )
          return;

        const inputName = await fw.ui.prompt('请输入对方的用户名以确认：\n\n    ' + username, {
          title: '第三次确认',
          type: 'danger',
          placeholder: username,
          validate: function (v) {
            if (String(v).trim() !== username) return '用户名不匹配';
            return null;
          },
        });
        if (inputName === null) return;

        const inputKeyword = await fw.ui.prompt(
          '请输入下面这句话（包含标点，一字不差）：\n\n    我确认接替站长身份，一切后果自负',
          {
            title: '第四次确认',
            type: 'danger',
            validate: function (v) {
              if (String(v).trim() !== '我确认接替站长身份，一切后果自负') return '文字不匹配';
              return null;
            },
          },
        );
        if (inputKeyword === null) return;

        const inputCount = await fw.ui.prompt(
          '请输入数字 ' + '3'.repeat(3) + ' 的阿拉伯数字形式：',
          {
            title: '第五次确认',
            type: 'danger',
            validate: function (v) {
              if (String(v).trim() !== '333') return '数字不匹配';
              return null;
            },
          },
        );
        if (inputCount === null) return;

        const password = await fw.ui.prompt('请输入你的账号密码以完成接替：', {
          title: '最后一步',
          type: 'danger',
          password: true,
          validate: function (v) {
            if (!v) return '密码不能为空';
            return null;
          },
        });
        if (password === null) return;

        transferBtn.disabled = true;
        transferBtn.textContent = '接替中…';

        try {
          const r = await fetch('/api/page/transfer-owner', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: username, password: password }),
          });
          const res = await r.json();

          if (r.ok) {
            await fw.ui.alert(
              '接替完成\n\n' +
                '新站长：' +
                res.newOwner +
                '\n' +
                '旧站长：' +
                res.formerOwner +
                '\n\n' +
                '将在 2 秒后返回主页。',
              { type: 'success' },
            );
            setTimeout(function () {
              location.href = '/';
            }, 2000);
            return;
          }
          await fw.ui.alert('接替失败：' + ((res && res.error) || '未知错误'), { type: 'error' });
        } catch (e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }

        transferBtn.disabled = false;
        transferBtn.textContent = '接替站长身份';
      });
    }
  }
})();
