/* ==============================================================
   user-page.js — 用户页面的交互逻辑
   ============================================================== */

(function() {
  'use strict';

  var fw = window.fw || {};
  var data = fw.userPageData || {};
  var isSelf = !!data.isSelf;
  var isOwnerViewing = !!data.isOwnerViewing;
  var isAdminViewing = !!data.isAdminViewing;
  var username = data.username || '';
  var targetUserId = data.userId;
  var tabSize = data.tabSize || 2;

  function el(id) { return document.getElementById(id); }

  // ============================================================
  // Tab 切换（所有人都能切）
  // ============================================================
  var tabs = document.querySelectorAll('.user-tab');
  var panes = document.querySelectorAll('.user-pane');
  tabs.forEach(function(tab) {
    tab.addEventListener('click', function() {
      var key = this.getAttribute('data-tab');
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

  // ============================================================
  // 消息（仅自己）
  // ============================================================
  if (isSelf) bindMessages();

  function bindMessages() {
    var tab = document.getElementById('userMessagesTab');
    var badge = document.getElementById('userMessagesBadge');
    var listEl = document.getElementById('userMessagesList');
    if (!tab || !listEl) return;

    var loaded = false;
    var messages = [];

    function esc(s) { return window.fw.esc(s); }

    function formatTime(ts) {
      if (!ts) return '';
      var d = new Date(ts);
      var pad = function (n) { return String(n).padStart(2, '0'); };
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

      listEl.innerHTML = messages.map(function (m) {
        var isUnread = !m.read_at;

        var senderName;
        if (m.from_username) {
          senderName = (typeof window.fw.displayName === 'function')
            ? window.fw.displayName(m.from_username, m.from_user_id)
            : esc(m.from_username);
        } else {
          senderName = '<span class="msg-sender-system">系统</span>';
        }

        //  预览：折叠所有空白 + 截断
        var flat = String(m.content || '').replace(/\s+/g, ' ').trim();
        var preview = flat.length > 60 ? flat.slice(0, 60) + '…' : flat;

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
        .then(function (r) { return r.json(); })
        .then(function (data) {
          if (!data || !Array.isArray(data.messages)) {
            listEl.innerHTML = '<div class="user-messages-empty">加载失败</div>';
            return;
          }
          messages = data.messages;
          updateBadge(data.unread || 0);
          renderList();
          loaded = true;
        })
        .catch(function (e) {
          listEl.innerHTML = '<div class="user-messages-empty">网络错误：' + esc(e.message) + '</div>';
        });
    }

    //  点击消息 → 展开 / 折叠；展开时标记已读
    listEl.addEventListener('click', function (e) {
      var item = e.target.closest && e.target.closest('.msg-item');
      if (!item) return;

      //  点击详情区域的链接 → 不折叠
      if (e.target.closest && e.target.closest('.msg-detail a')) return;

      //  在详情区域选中文字（有选区） → 不折叠
      if (item.classList.contains('msg-expanded')) {
        var sel = window.getSelection();
        if (sel && sel.toString().length > 0) return;
      }

      var id = item.getAttribute('data-id');
      if (!id) return;
      var m = messages.find(function (x) { return x.id === id; });
      if (!m) return;

      var detailEl = item.querySelector('.msg-detail');

      //  已展开 → 折叠
      if (item.classList.contains('msg-expanded')) {
        item.classList.remove('msg-expanded');
        detailEl.hidden = true;
        return;
      }

      //  展开：渲染完整内容
      item.classList.add('msg-expanded');
      detailEl.hidden = false;
      detailEl.innerHTML = (typeof window.fw.renderUserContent === 'function')
        ? window.fw.renderUserContent(m.content)
        : esc(m.content).replace(/\n/g, '<br>');

      //  标记已读（如果未读）
      if (!m.read_at) {
        fetch('/api/messages', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: id })
        })
          .then(function (r) { return r.json(); })
          .then(function (res) {
            if (res && res.success) {
              m.read_at = Date.now();
              item.classList.remove('msg-unread');
              updateBadge(res.unread || 0);
            }
          })
          .catch(function () {});
      }
    });

    //  打开 tab 时加载
    tab.addEventListener('click', function () {
      if (!loaded) fetchMessages();
    });

    //  进页面就拉一次，拿未读数
    fetch('/api/messages', { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data && typeof data.unread === 'number') {
          updateBadge(data.unread);
        }
      })
      .catch(function () {});
  }


  // ============================================================
  // 设置功能（仅自己）
  // ============================================================
  if (isSelf) bindSettings();

  // ============================================================
  // 管理功能（站长看别人）
  // ============================================================
  if ((isOwnerViewing || isAdminViewing) && !isSelf) bindAdmin();

  // ============================================================
  // 设置
  // ============================================================
  function bindSettings() {
    //  归一化非法 tabSize
    var VALID_TAB_SIZES = [1, 2, 3, 4, 5, 6, 8, 10, 12];
    if (VALID_TAB_SIZES.indexOf(tabSize) === -1) tabSize = 2;

    // ---- 更改头像 ----
    var avatarBtn = el('usEditAvatar');
    if (avatarBtn) {
      avatarBtn.addEventListener('click', function() {
        var input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.addEventListener('change', function() {
          var file = input.files && input.files[0];
          if (!file) return;
          if (file.size > 5 * 1024 * 1024) {
            fw.ui.alert('原图不能超过 5MB');
            return;
          }
          var reader = new FileReader();
          reader.onload = function() {
            var img = new Image();
            img.onload = function() {
              var size = Math.min(img.width, img.height);
              var sx = (img.width - size) / 2;
              var sy = (img.height - size) / 2;
              var canvas = document.createElement('canvas');
              canvas.width = 256;
              canvas.height = 256;
              var ctx = canvas.getContext('2d');
              ctx.drawImage(img, sx, sy, size, size, 0, 0, 256, 256);
              var dataUrl = canvas.toDataURL('image/png');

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

    // ---- 更改个人简介（页面内编辑） ----
    var bioBtn = el('usEditBio');
    var bioEditor = el('bioEditor');
    var bioSimple = el('bioSimple');
    var bioTextarea = el('bioTextarea');
    var bioAdvanced = el('bioAdvanced');
    var bioCss = el('bioCss');
    var bioHtml = el('bioHtml');
    var bioAdvancedToggle = el('bioAdvancedToggle');
    var bioCancel = el('bioCancel');
    var bioSave = el('bioSave');

    // 纯文本 → <p> 分段
    function textToHtml(text) {
      var lines = String(text || '').split(/\r?\n/);
      var out = [];
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        if (line.trim() === '') continue;
        var escaped = line
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
        out.push('<p>' + escaped + '</p>');
      }
      return out.join('\n');
    }

    // HTML → 纯文本（用于切换时同步，不保留标签）
    function htmlToText(html) {
      var tmp = document.createElement('div');
      tmp.innerHTML = String(html || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<\/div>/gi, '\n')
        .replace(/<\/li>/gi, '\n');
      return (tmp.textContent || tmp.innerText || '')
        .replace(/\n{2,}/g, '\n')
        .trim();
    }

    // 切换模式时统一同步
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
        var rawBio = data.bio || '';
        var rawCss = data.bio_css || '';

        // 检测 bio 是否含 HTML 标签
        var hasHtml = /<[a-z][^>]*>/i.test(rawBio);

        bioHtml.value = rawBio;
        bioCss.value = rawCss;

        if (hasHtml) {
          // 默认高级模式
          bioTextarea.value = '';
          bioSimple.hidden = true;
          bioAdvanced.hidden = false;
          bioAdvancedToggle.textContent = '基础设置';
        } else {
          // 默认基础模式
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
        var bioValue, cssValue;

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

    // ---- 更改用户名 ----
    var changeUsernameBtn = el('usChangeUsername');
    if (changeUsernameBtn) {
      changeUsernameBtn.addEventListener('click', function () {
        openChangeUsernameModal();
      });
    }

    // ---- 更改密码 ----
    var changePasswordBtn = el('usChangePassword');
    if (changePasswordBtn) {
      changePasswordBtn.addEventListener('click', function () {
        openChangePasswordModal();
      });
    }

    // ---- Tab 键缩进 ----
    var VALID_TAB_SIZES = [1, 2, 3, 4, 5, 6, 8, 10, 12];
    var safeTabSize = VALID_TAB_SIZES.indexOf(tabSize) !== -1 ? tabSize : 2;

    var tabSizeSelect = el('usTabSize');
    if (tabSizeSelect) {
      tabSizeSelect.value = String(safeTabSize);
      tabSizeSelect.addEventListener('change', function () {
        var newSize = Number(tabSizeSelect.value);
        var oldValue = tabSize;
        tabSizeSelect.disabled = true;

        fetch('/api/update-preferences', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tabSize: newSize })
        })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (res.ok && res.data.success) {
            tabSize = res.data.tabSize;
            // 同步更新全局用户对象
            if (window.fw.getCurrentUser && window.fw.getCurrentUser()) {
              window.fw.getCurrentUser().tab_size = tabSize;
            }
          } else {
            tabSizeSelect.value = String(oldValue);
            fw.ui.alert('保存失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
          }
        })
        .catch(function (e) {
          tabSizeSelect.value = String(oldValue);
          fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        })
        .finally(function () {
          tabSizeSelect.disabled = false;
        });
      });
    }

    // ---- 特殊选项：重建反链（仅站长） ----
    var rebuildBtn = el('usRebuildBacklinks');
    if (rebuildBtn) {
      rebuildBtn.addEventListener('click', async function () {
        var ok = await fw.ui.confirm(
          '重建反链会扫描所有页面 HTML，可能需要几秒到几十秒。\n\n' +
          '用于修复：手动改 GitHub 上的 HTML 后反链没更新。\n\n' +
          '确定继续？',
          { title: '重建反链', type: 'warn' }
        );
        if (!ok) return;

        rebuildBtn.disabled = true;
        var oldText = rebuildBtn.textContent;
        rebuildBtn.textContent = '重建中…';

        try {
          var r = await fetch('/api/rebuild-backlinks', {
            method: 'POST',
            credentials: 'same-origin'
          });
          var data = await r.json();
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

    // ---- 退出登录 ----
    var logoutBtn = el('usLogout');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async function() {
        if (!await fw.ui.confirm('确定退出登录？', { type: 'warn' })) return;
        fetch('/api/logout', { method: 'POST', credentials: 'same-origin' })
          .then(function() { location.href = '/'; })
          .catch(function(e) { fw.ui.alert('网络错误：' + e.message, { type: 'error' }); });
      });
    }

    // ---- 注销账号 ----
    var deleteAccountBtn = el('usDeleteAccount');
    if (deleteAccountBtn) {
      deleteAccountBtn.addEventListener('click', async function() {

        if (!await fw.ui.confirm(
          '你的账号将被永久删除。此操作不可撤销。\n\n确定继续？',
          { title: '注销账号', type: 'danger' }
        )) return;

        var usernameInput = await fw.ui.prompt(
          '请输入你的用户名以确认：\n\n    ' + username,
          {
            title: '第二次确认',
            type: 'warn',
            placeholder: username,
            validate: function (v) {
              if (String(v).trim() !== username) return '用户名不匹配';
              return null;
            }
          }
        );
        if (usernameInput === null) return;

        var password = await fw.ui.prompt(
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
        .then(function (r) {
          return r.json().then(function (d) { return { ok: r.ok, data: d }; });
        })
        .then(async function (res) {
          if (res.ok) {
            await fw.ui.alert('账号已注销。\n\n即将返回主页。', { type: 'success' });
            setTimeout(function () { location.href = '/'; }, 1500);
          } else {
            await fw.ui.alert('注销失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
            deleteAccountBtn.disabled = false;
            deleteAccountBtn.textContent = '注销账号';
          }
        })
        .catch(async function (e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          deleteAccountBtn.disabled = false;
          deleteAccountBtn.textContent = '注销账号';
        });
      });
    }
    // ============================================================
    // 更改用户名
    // ============================================================
    function openChangeUsernameModal() {
      var old = document.getElementById('changeUsernameModal');
      if (old) old.parentNode.removeChild(old);

      var overlay = document.createElement('div');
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
      requestAnimationFrame(function () { overlay.classList.add('show'); });

      var newInput = overlay.querySelector('#cuNew');
      var pwdInput = overlay.querySelector('#cuPwd');
      var errEl = overlay.querySelector('#cuError');
      var cancelBtn = overlay.querySelector('#cuCancel');
      var submitBtn = overlay.querySelector('#cuSubmit');

      setTimeout(function () { newInput.focus(); }, 60);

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
        var newName = newInput.value.trim();
        var pwd = pwdInput.value;

        errEl.textContent = '';
        if (!newName) { errEl.textContent = '请填写新用户名'; return; }
        if (!pwd) { errEl.textContent = '请输入密码'; return; }
        if (newName === username) { errEl.textContent = '新用户名和当前用户名相同'; return; }

        submitBtn.disabled = true;
        submitBtn.textContent = '更改中…';

        try {
          var r = await fetch('/api/change-username', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ newUsername: newName, password: pwd })
          });
          var res = await r.json();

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

      [newInput, pwdInput].forEach(function (inp) {
        inp.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') submitBtn.click();
        });
        inp.addEventListener('input', function () { errEl.textContent = ''; });
      });
    }

    // ============================================================
    // 更改密码
    // ============================================================
    function openChangePasswordModal() {
      var old = document.getElementById('changePasswordModal');
      if (old) old.parentNode.removeChild(old);

      var overlay = document.createElement('div');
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
      requestAnimationFrame(function () { overlay.classList.add('show'); });

      var oldInput = overlay.querySelector('#cpOld');
      var newInput = overlay.querySelector('#cpNew');
      var confirmInput = overlay.querySelector('#cpConfirm');
      var errEl = overlay.querySelector('#cpError');
      var cancelBtn = overlay.querySelector('#cpCancel');
      var submitBtn = overlay.querySelector('#cpSubmit');

      setTimeout(function () { oldInput.focus(); }, 60);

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
        var oldPwd = oldInput.value;
        var newPwd = newInput.value;
        var confirmPwd = confirmInput.value;

        errEl.textContent = '';
        if (!oldPwd) { errEl.textContent = '请输入当前密码'; return; }
        if (!newPwd) { errEl.textContent = '请输入新密码'; return; }
        if (newPwd.length < 6) { errEl.textContent = '密码至少需要 6 位'; return; }
        if (newPwd !== confirmPwd) { errEl.textContent = '两次输入的新密码不一致'; return; }
        if (newPwd === oldPwd) { errEl.textContent = '新密码不能和旧密码相同'; return; }

        submitBtn.disabled = true;
        submitBtn.textContent = '更改中…';

        try {
          var r = await fetch('/api/change-password', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ oldPassword: oldPwd, newPassword: newPwd })
          });
          var res = await r.json();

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

      [oldInput, newInput, confirmInput].forEach(function (inp) {
        inp.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') submitBtn.click();
        });
        inp.addEventListener('input', function () { errEl.textContent = ''; });
      });
    }
  }

  // ============================================================
  // 管理（站长看别人）
  // ============================================================
  function bindAdmin() {

    // ============================================================
    // 弹窗注入：时长选择
    // ============================================================
    if (!document.getElementById('punishModal')) {
      var modalHtml =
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

    var punishModal  = document.getElementById('punishModal');
    var punishTitle  = document.getElementById('punishTitle');
    var punishCancel = document.getElementById('punishCancel');
    var pendingPunish = null;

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
        var ms = Number(b.getAttribute('data-ms'));
        var p = pendingPunish;
        closePunishModal();
        submitPunishment(p.btn, p.action, ms);
      });
    });

    // ============================================================
    // 提交惩罚（禁言/封禁/解除）
    // ============================================================
    function submitPunishment(btn, action, durationMs) {
      btn.disabled = true;
      var oldText = btn.textContent;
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
            var label = {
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
    
    // ============================================================
    // 禁言
    // ============================================================
    var muteBtn = el('uaToggleMute');
    if (muteBtn) {
      muteBtn.addEventListener('click', async function() {
        var mode = muteBtn.getAttribute('data-mode');
        if (mode === 'unmute') {
          if (!await fw.ui.confirm('确定解除「' + username + '」的禁言？', { type: 'warn' })) return;
          submitPunishment(muteBtn, 'unmute', 0);
        } else {
          openPunishModal(muteBtn, 'mute');
        }
      });
    }

    // ============================================================
    // 封禁
    // ============================================================
    var banBtn = el('uaToggleBan');
    if (banBtn) {
      banBtn.addEventListener('click', async function() {
        var mode = banBtn.getAttribute('data-mode');
        if (mode === 'unban') {
          if (!await fw.ui.confirm('确定解除「' + username + '」的封禁？', { type: 'warn' })) return;
          submitPunishment(banBtn, 'unban', 0);
        } else {
          openPunishModal(banBtn, 'ban');
        }
      });
    }

    // ============================================================
    // 设为/取消管理员（合并后）
    // ============================================================
    var adminToggle = el('uaToggleAdmin');
    if (adminToggle) {
      adminToggle.addEventListener('click', async function() {
        var mode = adminToggle.getAttribute('data-mode');
        var makeAdmin = mode === 'add';
        if (!await fw.ui.confirm(
          makeAdmin
            ? '确定将「' + username + '」设为管理员？'
            : '确定取消「' + username + '」的管理员权限？',
          { type: 'warn' }
        )) return;

        adminToggle.disabled = true;
        var oldText = adminToggle.textContent;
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

    // ============================================================
    // 信任此用户
    // ============================================================
    var trustToggle = el('uaToggleTrust');
    if (trustToggle) {
      trustToggle.addEventListener('click', async function () {
        var isCurrentlyTrusted = trustToggle.textContent.trim() === '取消信任';
        var makeTrusted = !isCurrentlyTrusted;

        var ok = await fw.ui.confirm(
          makeTrusted
            ? '确定信任「' + username + '」？\n\n' +
              '该用户修改个人简介时可以绕过 HTML / CSS 白名单过滤。\n\n' +
              '只应信任你完全信赖的人。'
            : '确定取消信任「' + username + '」？',
          { title: makeTrusted ? '信任此用户' : '不再信任此用户', type: 'warn' }
        );
        if (!ok) return;

        trustToggle.disabled = true;
        var oldText = trustToggle.textContent;
        trustToggle.textContent = '处理中…';

        try {
          var r = await fetch('/api/set-trusted', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              targetId: targetUserId,
              trusted: makeTrusted
            })
          });
          var data = await r.json();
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

    // ============================================================
    // 接替站长身份（原有逻辑，保持不变）
    // ============================================================
    var transferBtn = el('uaTransferOwner');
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

        var inputName = await fw.ui.prompt(
          '请输入对方的用户名以确认：\n\n    ' + username,
          {
            title: '第三次确认',
            type: 'danger',
            placeholder: username,
            validate: function (v) {
              if (String(v).trim() !== username) return '用户名不匹配';
              return null;
            }
          }
        );
        if (inputName === null) return;

        var inputKeyword = await fw.ui.prompt(
          '请输入下面这句话（包含标点，一字不差）：\n\n    我确认接替站长身份，一切后果自负',
          {
            title: '第四次确认',
            type: 'danger',
            validate: function (v) {
              if (String(v).trim() !== '我确认接替站长身份，一切后果自负') return '文字不匹配';
              return null;
            }
          }
        );
        if (inputKeyword === null) return;

        var inputCount = await fw.ui.prompt(
          '请输入数字 ' + '3'.repeat(3) + ' 的阿拉伯数字形式：',
          {
            title: '第五次确认',
            type: 'danger',
            validate: function (v) {
              if (String(v).trim() !== '333') return '数字不匹配';
              return null;
            }
          }
        );
        if (inputCount === null) return;

        var password = await fw.ui.prompt(
          '请输入你的账号密码以完成接替：',
          {
            title: '最后一步',
            type: 'danger',
            password: true,
            validate: function (v) {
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
        .then(function (r) {
          return r.json().then(function (d) { return { ok: r.ok, data: d }; });
        })
        .then(async function (res) {
          if (res.ok) {
            await fw.ui.alert(
              '接替完成\n\n' +
              '新站长：' + res.data.newOwner + '\n' +
              '旧站长：' + res.data.formerOwner + '\n\n' +
              '将在 2 秒后返回主页。',
              { type: 'success' }
            );
            setTimeout(function () { location.href = '/'; }, 2000);
          } else {
            await fw.ui.alert('接替失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
            transferBtn.disabled = false;
            transferBtn.textContent = '接替站长身份';
          }
        })
        .catch(async function (e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          transferBtn.disabled = false;
          transferBtn.textContent = '接替站长身份';
        });
      });
    }
  }

})();