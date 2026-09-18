/* ==============================================================
   user-page.js — 用户页面的交互逻辑
   ============================================================== */

(function() {
  'use strict';

  var fw = window.fw || {};
  var data = fw.userPageData || {};
  var isSelf = !!data.isSelf;
  var isOwnerViewing = !!data.isOwnerViewing;
  var username = data.username || '';

  var esc = fw.esc;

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
  // 设置功能（仅自己）
  // ============================================================
  if (isSelf) bindSettings();

  // ============================================================
  // 管理功能（站长看别人）
  // ============================================================
  if (isOwnerViewing && !isSelf) bindAdmin();

  // ============================================================
  // 设置
  // ============================================================
  function bindSettings() {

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
            alert('原图不能超过 5MB');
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
              .then(function(res) {
                if (res.ok) { location.reload(); }
                else {
                  alert('❌ 上传失败：' + ((res.data && res.data.error) || '未知错误'));
                  avatarBtn.disabled = false;
                  avatarBtn.textContent = '更改头像';
                }
              })
              .catch(function(e) {
                alert('❌ 网络错误：' + e.message);
                avatarBtn.disabled = false;
                avatarBtn.textContent = '更改头像';
              });
            };
            img.onerror = function() { alert('❌ 图片格式无法解析'); };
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

      bioSave.addEventListener('click', function() {
        var bioValue, cssValue;

        if (bioAdvanced.hidden) {
          bioValue = textToHtml(bioTextarea.value);
          cssValue = '';
        } else {
          bioValue = bioHtml.value.trim();
          cssValue = bioCss.value.trim();
        }

        if (bioValue.length > 20000) {
          alert('个人简介过长（超过 20000 字符）');
          return;
        }
        if (cssValue.length > 20000) {
          alert('CSS 过长（超过 20000 字符）');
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
        .then(function(res) {
          if (res.ok) { location.reload(); }
          else {
            alert('❌ 保存失败：' + ((res.data && res.data.error) || '未知错误'));
            bioSave.disabled = false;
            bioSave.textContent = '保存';
          }
        })
        .catch(function(e) {
          alert('❌ 网络错误：' + e.message);
          bioSave.disabled = false;
          bioSave.textContent = '保存';
        });
      });
    }

    // ---- 退出登录 ----
    var logoutBtn = el('usLogout');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', function() {
        if (!confirm('确定退出登录？')) return;
        fetch('/api/logout', { method: 'POST', credentials: 'same-origin' })
          .then(function() { location.href = '/start.html'; })
          .catch(function(e) { alert('网络错误：' + e.message); });
      });
    }

    // ---- 注销账号 ----
    var deleteAccountBtn = el('usDeleteAccount');
    if (deleteAccountBtn) {
      deleteAccountBtn.addEventListener('click', function() {

        if (!confirm(
          '⚠️ 注销账号\n\n' +
          '你的账号将被永久删除。此操作不可撤销。\n\n' +
          '确定继续？'
        )) return;

        var usernameInput = prompt(
          '⚠️ 第二次确认\n\n' +
          '请输入你的用户名以确认：\n\n' +
          '    ' + username + '\n\n' +
          '（区分大小写）'
        );
        if (usernameInput === null) return;
        if (usernameInput.trim() !== username) {
          alert('❌ 用户名不匹配，已取消。');
          return;
        }

        var password = prompt(
          '⚠️ 最后一步\n\n' +
          '请输入你的账号密码：'
        );
        if (password === null) return;
        if (!password) { alert('❌ 密码错误，已取消。'); return; }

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
        .then(function(res) {
          if (res.ok) {
            alert('✅ 账号已注销。\n\n即将返回主页。');
            setTimeout(function() { location.href = '/start.html'; }, 1500);
          } else {
            alert('❌ 注销失败：' + ((res.data && res.data.error) || '未知错误'));
            deleteAccountBtn.disabled = false;
            deleteAccountBtn.textContent = '注销账号';
          }
        })
        .catch(function(e) {
          alert('❌ 网络错误：' + e.message);
          deleteAccountBtn.disabled = false;
          deleteAccountBtn.textContent = '注销账号';
        });
      });
    }
  }

  // ============================================================
  // 管理（站长看别人）
  // ============================================================
  function bindAdmin() {

    // ---- 设为管理员 ----
    var setAdminBtn = el('uaSetAdmin');
    if (setAdminBtn) {
      setAdminBtn.addEventListener('click', function() {
        if (!confirm('确定将「' + username + '」设为管理员？')) return;
        setAdminBtn.disabled = true;
        setAdminBtn.textContent = '设置中…';

        fetch('/api/set-admin', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: username, admin: true })
        })
        .then(function(r) {
          return r.json().then(function(d) { return { ok: r.ok, data: d }; });
        })
        .then(function(res) {
          if (res.ok) {
            alert('✅ 已设为管理员。');
            location.reload();
          } else {
            alert('❌ 失败：' + ((res.data && res.data.error) || '未知错误'));
            setAdminBtn.disabled = false;
            setAdminBtn.textContent = '设为管理员';
          }
        })
        .catch(function(e) {
          alert('❌ 网络错误：' + e.message);
          setAdminBtn.disabled = false;
          setAdminBtn.textContent = '设为管理员';
        });
      });
    }

    // ---- 取消管理员 ----
    var removeAdminBtn = el('uaRemoveAdmin');
    if (removeAdminBtn) {
      removeAdminBtn.addEventListener('click', function() {
        if (!confirm('确定取消「' + username + '」的管理员权限？')) return;
        removeAdminBtn.disabled = true;
        removeAdminBtn.textContent = '设置中…';

        fetch('/api/set-admin', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: username, admin: false })
        })
        .then(function(r) {
          return r.json().then(function(d) { return { ok: r.ok, data: d }; });
        })
        .then(function(res) {
          if (res.ok) {
            alert('✅ 已取消管理员。');
            location.reload();
          } else {
            alert('❌ 失败：' + ((res.data && res.data.error) || '未知错误'));
            removeAdminBtn.disabled = false;
            removeAdminBtn.textContent = '取消管理员';
          }
        })
        .catch(function(e) {
          alert('❌ 网络错误：' + e.message);
          removeAdminBtn.disabled = false;
          removeAdminBtn.textContent = '取消管理员';
        });
      });
    }

    // ---- 接替站长（多重确认 + 密码）----
    var transferBtn = el('uaTransferOwner');
    if (transferBtn) {
      transferBtn.addEventListener('click', function() {

        // 1
        if (!confirm(
          '⚠️ 接替站长身份\n\n' +
          '你正在把「站长」身份转给用户：\n\n' +
          '    ' + username + '\n\n' +
          '接替后：\n' +
          '  · 对方成为新站长\n' +
          '  · 你降为「旧站长」（权限等同管理员）\n\n' +
          '此操作不可逆，确定继续？'
        )) return;

        // 2
        if (!confirm(
          '⚠️ 再次确认\n\n' +
          '真的要把站长身份转给「' + username + '」？\n\n' +
          '请认真考虑：接替后你无法通过任何界面把身份拿回来。'
        )) return;

        // 3
        var inputName = prompt(
          '⚠️ 第三次确认\n\n' +
          '请输入对方的用户名以确认：\n\n' +
          '    ' + username + '\n\n' +
          '（区分大小写）'
        );
        if (inputName === null) return;
        if (inputName.trim() !== username) {
          alert('❌ 用户名不匹配，已取消。');
          return;
        }

        // 4
        var inputKeyword = prompt(
          '⚠️ 第四次确认\n\n' +
          '请输入下面这句话（包含标点，一字不差）：\n\n' +
          '    我确认接替站长身份，一切后果自负\n'
        );
        if (inputKeyword === null) return;
        if (inputKeyword.trim() !== '我确认接替站长身份，一切后果自负') {
          alert('❌ 文字不匹配，已取消。');
          return;
        }

        // 5
        var inputCount = prompt(
          '⚠️ 第五次确认\n\n' +
          '请输入数字 ' + '3'.repeat(3) + ' 的阿拉伯数字形式：'
        );
        if (inputCount === null) return;
        if (inputCount.trim() !== '333') {
          alert('❌ 数字不匹配，已取消。');
          return;
        }

        // 6 密码
        var password = prompt(
          '⚠️ 最后一步\n\n' +
          '请输入你的账号密码以完成接替：'
        );
        if (password === null) return;
        if (!password) { alert('❌ 密码不能为空，已取消。'); return; }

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
        .then(function(res) {
          if (res.ok) {
            alert(
              '✅ 接替完成\n\n' +
              '新站长：' + res.data.newOwner + '\n' +
              '旧站长：' + res.data.formerOwner + '\n\n' +
              '将在 2 秒后返回主页。'
            );
            setTimeout(function() { location.href = '/start.html'; }, 2000);
          } else {
            alert('❌ 接替失败：' + ((res.data && res.data.error) || '未知错误'));
            transferBtn.disabled = false;
            transferBtn.textContent = '接替站长身份';
          }
        })
        .catch(function(e) {
          alert('❌ 网络错误：' + e.message);
          transferBtn.disabled = false;
          transferBtn.textContent = '接替站长身份';
        });
      });
    }
  }

})();