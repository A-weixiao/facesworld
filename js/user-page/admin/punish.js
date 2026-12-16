// 用户页面：管理面板 · 禁言与封禁
//
// 弹窗与三个切换按钮共用 submitPunishment，所以放在同一个模块里。

(function () {
  'use strict';

  window.fw.userPage.register('admin.punish', function (ctx) {
    const fw = ctx.fw;
    const el = ctx.el;
    const username = ctx.username;
    const targetUserId = ctx.targetUserId;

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

  });
})();
