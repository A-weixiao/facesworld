/* ==============================================================
   user-page.js — 用户页面的交互逻辑
   由 /users/{username} 生成的 HTML 引用
   读 window.__userPageData 拿上下文
   ============================================================== */

(function() {
  'use strict';

  var data = window.__userPageData || {};
  var isSelf = !!data.isSelf;
  var username = data.username || '';

  function el(id) { return document.getElementById(id); }

  // ============================================================
  // Tab 切换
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

  // 下面的设置功能只在自己看自己页面时绑定
  if (!isSelf) return;

  // ============================================================
  // 更改头像
  // ============================================================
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
            // 居中裁剪成正方形 + 缩放到 256×256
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
              if (res.ok) {
                location.reload();
              } else {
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
          img.onerror = function() {
            alert('❌ 图片格式无法解析');
          };
          img.src = reader.result;
        };
        reader.readAsDataURL(file);
      });
      input.click();
    });
  }

  // ============================================================
  // 更改个人简介
  // ============================================================
  var bioBtn = el('usEditBio');
  if (bioBtn) {
    bioBtn.addEventListener('click', function() {
      var current = document.querySelector('.user-bio');
      var currentText = current ? current.textContent.trim() : '';
      var newBio = prompt('请输入新的个人简介（最长 500 字，留空取消）：', currentText);
      if (newBio === null) return;
      newBio = newBio.trim();
      if (!newBio) {
        alert('个人简介不能为空');
        return;
      }
      if (newBio.length > 500) {
        alert('个人简介不能超过 500 字（当前 ' + newBio.length + ' 字）');
        return;
      }

      bioBtn.disabled = true;
      bioBtn.textContent = '保存中…';

      fetch('/api/update-profile', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bio: newBio })
      })
      .then(function(r) {
        return r.json().then(function(d) { return { ok: r.ok, data: d }; });
      })
      .then(function(res) {
        if (res.ok) {
          location.reload();
        } else {
          alert('❌ 保存失败：' + ((res.data && res.data.error) || '未知错误'));
          bioBtn.disabled = false;
          bioBtn.textContent = '更改个人简介';
        }
      })
      .catch(function(e) {
        alert('❌ 网络错误：' + e.message);
        bioBtn.disabled = false;
        bioBtn.textContent = '更改个人简介';
      });
    });
  }

  // ============================================================
  // 退出登录
  // ============================================================
  var logoutBtn = el('usLogout');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', function() {
      if (!confirm('确定退出登录？')) return;
      fetch('/api/logout', { method: 'POST', credentials: 'same-origin' })
        .then(function() { location.href = '/start.html'; })
        .catch(function(e) { alert('网络错误：' + e.message); });
    });
  }

  // ============================================================
  // 注销账号（多重确认）
  // ============================================================
  var deleteAccountBtn = el('usDeleteAccount');
  if (deleteAccountBtn) {
    deleteAccountBtn.addEventListener('click', function() {

      // 第 1 步：警告
      if (!confirm(
        '⚠️ 注销账号\n\n' +
        '你的账号将被永久删除。此操作不可撤销，且此用户名将无法再次注册。\n\n' +
        '如果还有未删除的页面或草稿，注销会被拒绝。\n\n' +
        '确定继续？'
      )) return;

      // 第 2 步：再次确认
      if (!confirm(
        '⚠️ 再次确认\n\n' +
        '真的要注销吗？\n\n' +
        '注意：注销只删除账号，不会删除你的页面和草稿。\n' +
        '如果想保留账号，请点「取消」。'
      )) return;

      // 第 3 步：输入用户名
      var usernameInput = prompt(
        '⚠️ 第三次确认\n\n' +
        '请输入你的用户名以确认：\n\n' +
        '    ' + username + '\n\n' +
        '（区分大小写）'
      );
      if (usernameInput === null) return;
      if (usernameInput.trim() !== username) {
        alert('❌ 用户名不匹配，已取消。');
        return;
      }

      // 第 4 步：输入密码
      var password = prompt(
        '⚠️ 最后一步\n\n' +
        '请输入你的账号密码：\n\n' +
        '（若密码错误，注销会被拒绝）'
      );
      if (password === null) return;
      if (!password) {
        alert('❌ 密码不能为空，已取消。');
        return;
      }

      // 发送请求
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
          setTimeout(function() {
            location.href = '/start.html';
          }, 1500);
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

})();