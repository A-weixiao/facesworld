// 用户页面：设置面板 · 账号
//
// 邮箱管理（多邮箱列表、绑定新邮箱、验证码倒计时）、退出登录、
// 注销账号（多重确认）。

(function () {
  'use strict';

  window.fw.userPage.register('settings.account', function (ctx) {
    const fw = ctx.fw;
    const el = ctx.el;
    const username = ctx.username;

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
        // 不自动聚焦输入框（原来这里有 emInput.focus()）
      });

      // 添加邮箱弹窗有输入框，点空白遮罩不关闭 —— 避免填到一半误触把输入
      // 清掉。这个弹窗原来只有点遮罩一种关闭方式（没有取消按钮），所以
      // 给它补上 Esc 关闭。
      document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape' && e.key !== 'Esc') return;
        if (emAddModal.hidden) return;
        if (e.isComposing) return; // 输入法组合中的 Esc 是取消输入
        e.preventDefault();
        emAddModal.hidden = true;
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
  });
})();
