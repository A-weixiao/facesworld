// 用户页面：管理面板 · 警告
//
// 三档警告：提醒（不计数）、警告（计 1 次）、严重警告（计 2 次）。
// 警告记录展示最近 5 条，仅站长可撤销。两者共用弹窗状态，
// 所以放在同一个模块里。

(function () {
  'use strict';

  window.fw.userPage.register('admin.warn', function (ctx) {
    const fw = ctx.fw;
    const el = ctx.el;
    const targetUserId = ctx.targetUserId;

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

  });
})();
