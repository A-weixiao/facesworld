// 用户页面交互：tab 切换 + 消息 + 设置 + 管理

(function() {
  'use strict';

  const fw = window.fw || {};
  const data = fw.userPageData || {};
  const isSelf = !!data.isSelf;
  const isOwnerViewing = !!data.isOwnerViewing;
  const isAdminViewing = !!data.isAdminViewing;
  const username = data.username || '';
  const targetUserId = data.userId;
  let tabSize = data.tabSize || 2;

  function el(id) { return document.getElementById(id); }

  // Tab 切换（所有人都能切）
  const tabs = document.querySelectorAll('.user-tab');
  const panes = document.querySelectorAll('.user-pane');
  tabs.forEach(function(tab) {
    tab.addEventListener('click', function() {
      const key = this.getAttribute('data-tab');
      tabs.forEach(function(t) { t.classList.remove('active'); });
      this.classList.add('active');
      panes.forEach(function(p) {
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

  function bindMessages() {
    const tab = document.getElementById('userMessagesTab');
    const badge = document.getElementById('userMessagesBadge');
    const listEl = document.getElementById('userMessagesList');
    if (!tab || !listEl) return;

    let loaded = false;
    let messages = [];

    function esc(s) { return window.fw.esc(s); }

    function formatTime(ts) {
      if (!ts) return '';
      const d = new Date(ts);
      const pad = function(n) { return String(n).padStart(2, '0'); };
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
             ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    }

    function updateBadge(n) {
      if (!badge) return;
      if (n > 0) {
        badge.textContent = n > 99 ? '99+' : String(n);
        badge.hidden = false;
      } else {
        badge.hidden = true;
      }
    }

    function renderList() {
      if (!messages.length) {
        listEl.innerHTML = '<div class="user-messages-empty">暂无消息</div>';
        return;
      }

      listEl.innerHTML = messages.map(function(m) {
        const isUnread = !m.read_at;

        let senderName;
        if (m.from_username) {
          senderName = (typeof window.fw.displayName === 'function')
            ? window.fw.displayName(m.from_username, m.from_user_id)
            : esc(m.from_username);
        } else {
          senderName = '<span class="msg-sender-system">系统</span>';
        }

        // 预览：折叠所有空白 + 截断
        const flat = String(m.content || '').replace(/\s+/g, ' ').trim();
        const preview = flat.length > 60 ? flat.slice(0, 60) + '…' : flat;

        return '<div class="msg-item' + (isUnread ? ' msg-unread' : '') + '" ' +
          'data-id="' + esc(m.id) + '">' +
          '<span class="msg-sender">' + senderName + '</span>' +
          '<span class="msg-preview">' + esc(preview) + '</span>' +
          '<span class="msg-time">' + esc(formatTime(m.created_at)) + '</span>' +
          '<div class="msg-detail" hidden></div>' +
        '</div>';
      }).join('');
    }

    function fetchMessages() {
      listEl.innerHTML = '<div class="user-messages-loading">正在加载…</div>';
      fetch('/api/messages', { credentials: 'same-origin' })
        .then(function(r) { return r.json(); })
        .then(function(data) {
          if (!data || !Array.isArray(data.messages)) {
            listEl.innerHTML = '<div class="user-messages-empty">加载失败</div>';
            return;
          }
          messages = data.messages;
          updateBadge(data.unread || 0);
          renderList();
          loaded = true;
        })
        .catch(function(e) {
          listEl.innerHTML = '<div class="user-messages-empty">网络错误：' + esc(e.message) + '</div>';
        });
    }

    // 点击消息 → 展开 / 折叠；展开时标记已读
    listEl.addEventListener('click', function(e) {
      const item = e.target.closest && e.target.closest('.msg-item');
      if (!item) return;

      // 点击详情里的链接 → 不折叠
      if (e.target.closest && e.target.closest('.msg-detail a')) return;

      // 在详情里选中文字 → 不折叠
      if (item.classList.contains('msg-expanded')) {
        const sel = window.getSelection();
        if (sel && sel.toString().length > 0) return;
      }

      const id = item.getAttribute('data-id');
      if (!id) return;
      const m = messages.find(function(x) { return x.id === id; });
      if (!m) return;

      const detailEl = item.querySelector('.msg-detail');

      if (item.classList.contains('msg-expanded')) {
        item.classList.remove('msg-expanded');
        detailEl.hidden = true;
        return;
      }

      item.classList.add('msg-expanded');
      detailEl.hidden = false;
      detailEl.innerHTML = (typeof window.fw.renderUserContent === 'function')
        ? window.fw.renderUserContent(m.content)
        : esc(m.content).replace(/\n/g, '<br>');

      if (!m.read_at) {
        fetch('/api/messages', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: id })
        })
          .then(function(r) { return r.json(); })
          .then(function(res) {
            if (res && res.success) {
              m.read_at = Date.now();
              item.classList.remove('msg-unread');
              updateBadge(res.unread || 0);
            }
          })
          .catch(function() {});
      }
    });

    // 打开 tab 时按需加载
    tab.addEventListener('click', function() {
      if (!loaded) fetchMessages();
    });

    // 进页面就拉一次，拿未读数
    fetch('/api/messages', { credentials: 'same-origin' })
      .then(function(r) { return r.json(); })
      .then(function(data) {
        if (data && typeof data.unread === 'number') {
          updateBadge(data.unread);
        }
      })
      .catch(function() {});
  }

  function bindSettings() {
    const VALID_TAB_SIZES = [1, 2, 3, 4, 5, 6, 8, 10, 12];
    if (VALID_TAB_SIZES.indexOf(tabSize) === -1) tabSize = 2;

    const avatarBtn = el('usEditAvatar');
    if (avatarBtn) {
      avatarBtn.addEventListener('click', function() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.addEventListener('change', function() {
          const file = input.files && input.files[0];
          if (!file) return;
          if (file.size > 5 * 1024 * 1024) {
            fw.ui.alert('原图不能超过 5MB');
            return;
          }
          const reader = new FileReader();
          reader.onload = function() {
            const img = new Image();
            img.onload = function() {
              // 居中裁剪到 256×256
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

              fetch('/api/update-profile', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ avatar: dataUrl })
              })
              .then(function(r) {
                return r.json().then(function(d) { return { ok: r.ok, data: d }; });
              })
              .then(async function(res) {
                if (res.ok) { location.reload(); }
                else {
                  await fw.ui.alert('上传失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
                  avatarBtn.disabled = false;
                  avatarBtn.textContent = '更改头像';
                }
              })
              .catch(async function(e) {
                await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
                avatarBtn.disabled = false;
                avatarBtn.textContent = '更改头像';
              });
            };
            img.onerror = function() { fw.ui.alert('图片格式无法解析', { type: 'error' }); };
            img.src = reader.result;
          };
          reader.readAsDataURL(file);
        });
        input.click();
      });
    }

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

    // 纯文本 → <p> 分段
    function textToHtml(text) {
      const lines = String(text || '').split(/\r?\n/);
      const out = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.trim() === '') continue;
        const escaped = line
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
        out.push('<p>' + escaped + '</p>');
      }
      return out.join('\n');
    }

    // HTML → 纯文本（切换模式时同步，不保留标签）
    function htmlToText(html) {
      const tmp = document.createElement('div');
      tmp.innerHTML = String(html || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<\/div>/gi, '\n')
        .replace(/<\/li>/gi, '\n');
      return (tmp.textContent || tmp.innerText || '')
        .replace(/\n{2,}/g, '\n')
        .trim();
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
      bioBtn.addEventListener('click', function() {
        const rawBio = data.bio || '';
        const rawCss = data.bio_css || '';

        const hasHtml = /<[a-z][^>]*>/i.test(rawBio);

        bioHtml.value = rawBio;
        bioCss.value = rawCss;

        if (hasHtml) {
          // 已含 HTML → 默认高级模式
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

        setTimeout(function() {
          (hasHtml ? bioHtml : bioTextarea).focus();
        }, 50);
      });

      bioAdvancedToggle.addEventListener('click', function() {
        setMode(bioAdvanced.hidden ? 'advanced' : 'basic');
      });

      bioCancel.addEventListener('click', function() {
        bioEditor.hidden = true;
        bioBtn.disabled = false;
        bioBtn.textContent = '更改个人简介';
      });

      bioSave.addEventListener('click', async function() {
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

        fetch('/api/update-profile', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ bio: bioValue, bio_css: cssValue })
        })
        .then(function(r) {
          return r.json().then(function(d) { return { ok: r.ok, data: d }; });
        })
        .then(async function(res) {
          if (res.ok) { location.reload(); }
          else {
            await fw.ui.alert('保存失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
            bioSave.disabled = false;
            bioSave.textContent = '保存';
          }
        })
        .catch(async function(e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          bioSave.disabled = false;
          bioSave.textContent = '保存';
        });
      });
    }

    const changeUsernameBtn = el('usChangeUsername');
    if (changeUsernameBtn) {
      changeUsernameBtn.addEventListener('click', function() {
        openChangeUsernameModal();
      });
    }

    const changePasswordBtn = el('usChangePassword');
    if (changePasswordBtn) {
      changePasswordBtn.addEventListener('click', function() {
        openChangePasswordModal();
      });
    }

    const VALID_TAB_SIZES_2 = [1, 2, 3, 4, 5, 6, 8, 10, 12];
    const safeTabSize = VALID_TAB_SIZES_2.indexOf(tabSize) !== -1 ? tabSize : 2;

    const tabSizeSelect = el('usTabSize');
    if (tabSizeSelect) {
      tabSizeSelect.value = String(safeTabSize);
      tabSizeSelect.addEventListener('change', function() {
        const newSize = Number(tabSizeSelect.value);
        const oldValue = tabSize;
        tabSizeSelect.disabled = true;

        fetch('/api/update-preferences', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tabSize: newSize })
        })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(function(res) {
          if (res.ok && res.data.success) {
            tabSize = res.data.tabSize;
            // 同步全局用户对象
            if (window.fw.getCurrentUser && window.fw.getCurrentUser()) {
              window.fw.getCurrentUser().tab_size = tabSize;
            }
          } else {
            tabSizeSelect.value = String(oldValue);
            fw.ui.alert('保存失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
          }
        })
        .catch(function(e) {
          tabSizeSelect.value = String(oldValue);
          fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        })
        .finally(function() {
          tabSizeSelect.disabled = false;
        });
      });
    }

    // 重建反链（仅站长）
    const rebuildBtn = el('usRebuildBacklinks');
    if (rebuildBtn) {
      rebuildBtn.addEventListener('click', async function() {
        const ok = await fw.ui.confirm(
          '重建反链会扫描所有页面 HTML，可能需要几秒到几十秒。\n\n' +
          '用于修复：手动改 GitHub 上的 HTML 后反链没更新。\n\n' +
          '确定继续？',
          { title: '重建反链', type: 'warn' }
        );
        if (!ok) return;

        rebuildBtn.disabled = true;
        const oldText = rebuildBtn.textContent;
        rebuildBtn.textContent = '重建中…';

        try {
          const r = await fetch('/api/rebuild-backlinks', {
            method: 'POST',
            credentials: 'same-origin'
          });
          const data = await r.json();
          if (r.ok && data.success) {
            await fw.ui.alert(
              '反链重建完成。\n\n' +
              '扫描页面：' + (data.pageCount || 0) + ' 个\n' +
              '目标页面：' + (data.targetCount || 0) + ' 个',
              { type: 'success' }
            );
          } else {
            await fw.ui.alert(
              '重建失败：' + ((data && data.error) || '未知错误'),
              { type: 'error' }
            );
          }
        } catch (e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        } finally {
          rebuildBtn.disabled = false;
          rebuildBtn.textContent = oldText;
        }
      });
    }

    const logoutBtn = el('usLogout');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async function() {
        if (!await fw.ui.confirm('确定退出登录？', { type: 'warn' })) return;
        fetch('/api/logout', { method: 'POST', credentials: 'same-origin' })
          .then(function() { location.href = '/'; })
          .catch(function(e) { fw.ui.alert('网络错误：' + e.message, { type: 'error' }); });
      });
    }

    const deleteAccountBtn = el('usDeleteAccount');
    if (deleteAccountBtn) {
      deleteAccountBtn.addEventListener('click', async function() {

        if (!await fw.ui.confirm(
          '你的账号将被永久删除。此操作不可撤销。\n\n确定继续？',
          { title: '注销账号', type: 'danger' }
        )) return;

        const usernameInput = await fw.ui.prompt(
          '请输入你的用户名以确认：\n\n    ' + username,
          {
            title: '第二次确认',
            type: 'warn',
            placeholder: username,
            validate: function(v) {
              if (String(v).trim() !== username) return '用户名不匹配';
              return null;
            }
          }
        );
        if (usernameInput === null) return;

        const password = await fw.ui.prompt(
          '请输入你的账号密码：',
          {
            title: '最后一步',
            type: 'danger',
            password: true
          }
        );
        if (password === null) return;
        if (!password) {
          await fw.ui.alert('密码不能为空，已取消。', { type: 'warn' });
          return;
        }

        deleteAccountBtn.disabled = true;
        deleteAccountBtn.textContent = '注销中…';

        fetch('/api/delete-account', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: password })
        })
        .then(function(r) {
          return r.json().then(function(d) { return { ok: r.ok, data: d }; });
        })
        .then(async function(res) {
          if (res.ok) {
            await fw.ui.alert('账号已注销。\n\n即将返回主页。', { type: 'success' });
            setTimeout(function() { location.href = '/'; }, 1500);
          } else {
            await fw.ui.alert('注销失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
            deleteAccountBtn.disabled = false;
            deleteAccountBtn.textContent = '注销账号';
          }
        })
        .catch(async function(e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          deleteAccountBtn.disabled = false;
          deleteAccountBtn.textContent = '注销账号';
        });
      });
    }

    function openChangeUsernameModal() {
      const old = document.getElementById('changeUsernameModal');
      if (old) old.parentNode.removeChild(old);

      const overlay = document.createElement('div');
      overlay.className = 'ui-modal';
      overlay.id = 'changeUsernameModal';
      overlay.innerHTML =
        '<div class="ui-modal-box">' +
          '<div class="ui-modal-title">更改用户名</div>' +
          '<div class="ui-modal-message">' +
            '改用户名会同步更新你发布的所有页面、草稿和评论中的署名。<br>' +
            '此操作无法撤销。' +
          '</div>' +
          '<div class="ui-modal-input-wrap">' +
            '<input type="text" class="ui-modal-input" id="cuNew" placeholder="新用户名（3-20 字符）" autocomplete="off">' +
          '</div>' +
          '<div class="ui-modal-input-wrap">' +
            '<input type="password" class="ui-modal-input" id="cuPwd" placeholder="当前密码" autocomplete="current-password">' +
          '</div>' +
          '<div class="ui-modal-error" id="cuError"></div>' +
          '<div class="ui-modal-actions">' +
            '<button type="button" class="ui-modal-btn" id="cuCancel">取消</button>' +
            '<button type="button" class="ui-modal-btn primary" id="cuSubmit">确认更改</button>' +
          '</div>' +
        '</div>';

      document.body.appendChild(overlay);
      requestAnimationFrame(function() { overlay.classList.add('show'); });

      const newInput = overlay.querySelector('#cuNew');
      const pwdInput = overlay.querySelector('#cuPwd');
      const errEl = overlay.querySelector('#cuError');
      const cancelBtn = overlay.querySelector('#cuCancel');
      const submitBtn = overlay.querySelector('#cuSubmit');

      setTimeout(function() { newInput.focus(); }, 60);

      function close() {
        overlay.classList.remove('show');
        setTimeout(function() {
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        }, 200);
      }

      cancelBtn.addEventListener('click', close);
      overlay.addEventListener('click', function(e) {
        if (e.target === overlay) close();
      });

      submitBtn.addEventListener('click', async function() {
        const newName = newInput.value.trim();
        const pwd = pwdInput.value;

        errEl.textContent = '';
        if (!newName) { errEl.textContent = '请填写新用户名'; return; }
        if (!pwd) { errEl.textContent = '请输入密码'; return; }
        if (newName === username) { errEl.textContent = '新用户名和当前用户名相同'; return; }

        submitBtn.disabled = true;
        submitBtn.textContent = '更改中…';

        try {
          const r = await fetch('/api/change-username', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ newUsername: newName, password: pwd })
          });
          const res = await r.json();

          if (r.ok && res.success) {
            close();
            await fw.ui.alert(
              '用户名已改为「' + res.username + '」\n\n页面将跳转到新地址。',
              { type: 'success' }
            );
            location.href = '/users/' + encodeURIComponent(res.username);
          } else {
            errEl.textContent = (res && res.error) || '更改失败';
            submitBtn.disabled = false;
            submitBtn.textContent = '确认更改';
          }
        } catch (e) {
          errEl.textContent = '网络错误：' + e.message;
          submitBtn.disabled = false;
          submitBtn.textContent = '确认更改';
        }
      });

      [newInput, pwdInput].forEach(function(inp) {
        inp.addEventListener('keydown', function(e) {
          if (e.key === 'Enter') submitBtn.click();
        });
        inp.addEventListener('input', function() { errEl.textContent = ''; });
      });
    }

    function openChangePasswordModal() {
      const old = document.getElementById('changePasswordModal');
      if (old) old.parentNode.removeChild(old);

      const overlay = document.createElement('div');
      overlay.className = 'ui-modal';
      overlay.id = 'changePasswordModal';
      overlay.innerHTML =
        '<div class="ui-modal-box">' +
          '<div class="ui-modal-title">更改密码</div>' +
          '<div class="ui-modal-input-wrap">' +
            '<input type="password" class="ui-modal-input" id="cpOld" placeholder="当前密码" autocomplete="current-password">' +
          '</div>' +
          '<div class="ui-modal-input-wrap">' +
            '<input type="password" class="ui-modal-input" id="cpNew" placeholder="新密码（至少 6 位）" autocomplete="new-password">' +
          '</div>' +
          '<div class="ui-modal-input-wrap">' +
            '<input type="password" class="ui-modal-input" id="cpConfirm" placeholder="再次输入新密码" autocomplete="new-password">' +
          '</div>' +
          '<div class="ui-modal-error" id="cpError"></div>' +
          '<div class="ui-modal-actions">' +
            '<button type="button" class="ui-modal-btn" id="cpCancel">取消</button>' +
            '<button type="button" class="ui-modal-btn primary" id="cpSubmit">确认更改</button>' +
          '</div>' +
        '</div>';

      document.body.appendChild(overlay);
      requestAnimationFrame(function() { overlay.classList.add('show'); });

      const oldInput = overlay.querySelector('#cpOld');
      const newInput = overlay.querySelector('#cpNew');
      const confirmInput = overlay.querySelector('#cpConfirm');
      const errEl = overlay.querySelector('#cpError');
      const cancelBtn = overlay.querySelector('#cpCancel');
      const submitBtn = overlay.querySelector('#cpSubmit');

      setTimeout(function() { oldInput.focus(); }, 60);

      function close() {
        overlay.classList.remove('show');
        setTimeout(function() {
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        }, 200);
      }

      cancelBtn.addEventListener('click', close);
      overlay.addEventListener('click', function(e) {
        if (e.target === overlay) close();
      });

      submitBtn.addEventListener('click', async function() {
        const oldPwd = oldInput.value;
        const newPwd = newInput.value;
        const confirmPwd = confirmInput.value;

        errEl.textContent = '';
        if (!oldPwd) { errEl.textContent = '请输入当前密码'; return; }
        if (!newPwd) { errEl.textContent = '请输入新密码'; return; }
        if (newPwd.length < 6) { errEl.textContent = '密码至少需要 6 位'; return; }
        if (newPwd !== confirmPwd) { errEl.textContent = '两次输入的新密码不一致'; return; }
        if (newPwd === oldPwd) { errEl.textContent = '新密码不能和旧密码相同'; return; }

        submitBtn.disabled = true;
        submitBtn.textContent = '更改中…';

        try {
          const r = await fetch('/api/change-password', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ oldPassword: oldPwd, newPassword: newPwd })
          });
          const res = await r.json();

          if (r.ok && res.success) {
            close();
            await fw.ui.alert('密码已更改。', { type: 'success' });
          } else {
            errEl.textContent = (res && res.error) || '更改失败';
            submitBtn.disabled = false;
            submitBtn.textContent = '确认更改';
          }
        } catch (e) {
          errEl.textContent = '网络错误：' + e.message;
          submitBtn.disabled = false;
          submitBtn.textContent = '确认更改';
        }
      });

      [oldInput, newInput, confirmInput].forEach(function(inp) {
        inp.addEventListener('keydown', function(e) {
          if (e.key === 'Enter') submitBtn.click();
        });
        inp.addEventListener('input', function() { errEl.textContent = ''; });
      });
    }
  }

  function bindAdmin() {
    if (!document.getElementById('punishModal')) {
      const modalHtml =
        '<div class="auth-modal" id="punishModal" hidden>' +
          '<div class="auth-box">' +
            '<h3 id="punishTitle">禁言</h3>' +
            '<p class="punish-hint">选择时长（最多 7 天）</p>' +
            '<div class="punish-durations">' +
              '<button type="button" class="acc-btn" data-ms="3600000">1 小时</button>' +
              '<button type="button" class="acc-btn" data-ms="21600000">6 小时</button>' +
              '<button type="button" class="acc-btn" data-ms="86400000">1 天</button>' +
              '<button type="button" class="acc-btn" data-ms="259200000">3 天</button>' +
              '<button type="button" class="acc-btn" data-ms="604800000">7 天</button>' +
            '</div>' +
            '<div class="auth-actions">' +
              '<button type="button" class="acc-btn" id="punishCancel">取消</button>' +
            '</div>' +
          '</div>' +
        '</div>';
      document.body.insertAdjacentHTML('beforeend', modalHtml);
    }

    const punishModal  = document.getElementById('punishModal');
    const punishTitle  = document.getElementById('punishTitle');
    const punishCancel = document.getElementById('punishCancel');
    let pendingPunish = null;

    function openPunishModal(btn, action) {
      pendingPunish = { btn: btn, action: action };
      punishTitle.textContent = action === 'mute' ? '禁言' : '封禁';
      punishModal.hidden = false;
    }
    function closePunishModal() {
      punishModal.hidden = true;
      pendingPunish = null;
    }

    punishCancel.addEventListener('click', closePunishModal);
    punishModal.addEventListener('click', function(e) {
      if (e.target === punishModal) closePunishModal();
    });
    punishModal.querySelectorAll('.punish-durations button').forEach(function(b) {
      b.addEventListener('click', function() {
        if (!pendingPunish) return;
        const ms = Number(b.getAttribute('data-ms'));
        const p = pendingPunish;
        closePunishModal();
        submitPunishment(p.btn, p.action, ms);
      });
    });

    function submitPunishment(btn, action, durationMs) {
      btn.disabled = true;
      const oldText = btn.textContent;
      btn.textContent = '处理中…';

      fetch('/api/punish-user', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetId: targetUserId,
          action: action,
          durationMs: durationMs || 0
        })
      })
      .then(function(r) {
        return r.json().then(function(d) { return { ok: r.ok, data: d }; });
      })
      .then(async function(res) {
        if (res.ok && res.data.success) {
          if (res.data.applied) {
            const label = {
              mute: '禁言', ban: '封禁',
              unmute: '解除禁言', unban: '解除封禁'
            }[action] || action;
            await fw.ui.alert('已执行：' + label + '\n\n页面将刷新。', { type: 'success' });
            location.reload();
          } else {
            await fw.ui.alert(res.data.message || '已记录你的同意', { type: 'info' });
            btn.disabled = false;
            btn.textContent = oldText;
          }
        } else {
          await fw.ui.alert('失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
        }
      })
      .catch(async function(e) {
        await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        btn.disabled = false;
        btn.textContent = oldText;
      });
    }

    const muteBtn = el('uaToggleMute');
    if (muteBtn) {
      muteBtn.addEventListener('click', async function() {
        const mode = muteBtn.getAttribute('data-mode');
        if (mode === 'unmute') {
          if (!await fw.ui.confirm('确定解除「' + username + '」的禁言？', { type: 'warn' })) return;
          submitPunishment(muteBtn, 'unmute', 0);
        } else {
          openPunishModal(muteBtn, 'mute');
        }
      });
    }

    const banBtn = el('uaToggleBan');
    if (banBtn) {
      banBtn.addEventListener('click', async function() {
        const mode = banBtn.getAttribute('data-mode');
        if (mode === 'unban') {
          if (!await fw.ui.confirm('确定解除「' + username + '」的封禁？', { type: 'warn' })) return;
          submitPunishment(banBtn, 'unban', 0);
        } else {
          openPunishModal(banBtn, 'ban');
        }
      });
    }

    const adminToggle = el('uaToggleAdmin');
    if (adminToggle) {
      adminToggle.addEventListener('click', async function() {
        const mode = adminToggle.getAttribute('data-mode');
        const makeAdmin = mode === 'add';
        if (!await fw.ui.confirm(
          makeAdmin
            ? '确定将「' + username + '」设为管理员？'
            : '确定取消「' + username + '」的管理员权限？',
          { type: 'warn' }
        )) return;

        adminToggle.disabled = true;
        const oldText = adminToggle.textContent;
        adminToggle.textContent = '处理中…';

        fetch('/api/set-admin', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: username, admin: makeAdmin })
        })
        .then(function(r) {
          return r.json().then(function(d) { return { ok: r.ok, data: d }; });
        })
        .then(async function(res) {
          if (res.ok) {
            await fw.ui.alert('已' + (makeAdmin ? '设为管理员' : '取消管理员') + '。', { type: 'success' });
            location.reload();
          } else {
            await fw.ui.alert('失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
            adminToggle.disabled = false;
            adminToggle.textContent = oldText;
          }
        })
        .catch(async function(e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          adminToggle.disabled = false;
          adminToggle.textContent = oldText;
        });
      });
    }

    const trustToggle = el('uaToggleTrust');
    if (trustToggle) {
      trustToggle.addEventListener('click', async function() {
        const isCurrentlyTrusted = trustToggle.textContent.trim() === '取消信任';
        const makeTrusted = !isCurrentlyTrusted;

        const ok = await fw.ui.confirm(
          makeTrusted
            ? '确定信任「' + username + '」？\n\n' +
              '该用户修改个人简介时可以绕过 HTML / CSS 白名单过滤。\n\n' +
              '只应信任你完全信赖的人。'
            : '确定取消信任「' + username + '」？',
          { title: makeTrusted ? '信任此用户' : '不再信任此用户', type: 'warn' }
        );
        if (!ok) return;

        trustToggle.disabled = true;
        const oldText = trustToggle.textContent;
        trustToggle.textContent = '处理中…';

        try {
          const r = await fetch('/api/set-trusted', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              targetId: targetUserId,
              trusted: makeTrusted
            })
          });
          const data = await r.json();
          if (r.ok && data.success) {
            await fw.ui.alert(
              '已' + (makeTrusted ? '信任' : '取消信任') + '「' + username + '」。',
              { type: 'success' }
            );
            location.reload();
          } else {
            await fw.ui.alert('失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
            trustToggle.disabled = false;
            trustToggle.textContent = oldText;
          }
        } catch (e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          trustToggle.disabled = false;
          trustToggle.textContent = oldText;
        }
      });
    }

    const transferBtn = el('uaTransferOwner');
    if (transferBtn) {
      transferBtn.addEventListener('click', async function() {

        if (!await fw.ui.confirm(
          '你正在把「站长」身份转给用户：\n\n    ' + username + '\n\n' +
          '接替后：\n' +
          '  · 对方成为新站长\n' +
          '  · 你降为「旧站长」（权限等同管理员）\n\n' +
          '此操作不可逆，确定继续？',
          { title: '接替站长身份', type: 'danger' }
        )) return;

        if (!await fw.ui.confirm(
          '真的要把站长身份转给「' + username + '」？\n\n' +
          '请认真考虑：接替后你无法通过任何界面把身份拿回来。',
          { title: '再次确认', type: 'danger' }
        )) return;

        const inputName = await fw.ui.prompt(
          '请输入对方的用户名以确认：\n\n    ' + username,
          {
            title: '第三次确认',
            type: 'danger',
            placeholder: username,
            validate: function(v) {
              if (String(v).trim() !== username) return '用户名不匹配';
              return null;
            }
          }
        );
        if (inputName === null) return;

        const inputKeyword = await fw.ui.prompt(
          '请输入下面这句话（包含标点，一字不差）：\n\n    我确认接替站长身份，一切后果自负',
          {
            title: '第四次确认',
            type: 'danger',
            validate: function(v) {
              if (String(v).trim() !== '我确认接替站长身份，一切后果自负') return '文字不匹配';
              return null;
            }
          }
        );
        if (inputKeyword === null) return;

        const inputCount = await fw.ui.prompt(
          '请输入数字 ' + '3'.repeat(3) + ' 的阿拉伯数字形式：',
          {
            title: '第五次确认',
            type: 'danger',
            validate: function(v) {
              if (String(v).trim() !== '333') return '数字不匹配';
              return null;
            }
          }
        );
        if (inputCount === null) return;

        const password = await fw.ui.prompt(
          '请输入你的账号密码以完成接替：',
          {
            title: '最后一步',
            type: 'danger',
            password: true,
            validate: function(v) {
              if (!v) return '密码不能为空';
              return null;
            }
          }
        );
        if (password === null) return;

        transferBtn.disabled = true;
        transferBtn.textContent = '接替中…';

        fetch('/api/transfer-owner', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: username, password: password })
        })
        .then(function(r) {
          return r.json().then(function(d) { return { ok: r.ok, data: d }; });
        })
        .then(async function(res) {
          if (res.ok) {
            await fw.ui.alert(
              '接替完成\n\n' +
              '新站长：' + res.data.newOwner + '\n' +
              '旧站长：' + res.data.formerOwner + '\n\n' +
              '将在 2 秒后返回主页。',
              { type: 'success' }
            );
            setTimeout(function() { location.href = '/'; }, 2000);
          } else {
            await fw.ui.alert('接替失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
            transferBtn.disabled = false;
            transferBtn.textContent = '接替站长身份';
          }
        })
        .catch(async function(e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          transferBtn.disabled = false;
          transferBtn.textContent = '接替站长身份';
        });
      });
    }
  }

})();