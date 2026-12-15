// 审核工作台：封禁弹窗
//
// 从 admin/review.html 拆出。封禁是本页唯一会改动他人账号状态的操作，
// 单独一个文件便于审查。

(function () {
  'use strict';

  const R = window.adminReview;
  const ctx = R.ctx;
  const esc = R.esc;
  const apiPost = R.apiPost;
  const showError = R.showError;

  // 每次页面加载只创建一个弹窗，复用同一个节点。
  //
  // 这两个变量原先漏了声明：拆模块之前它们是内联脚本的模块级 let，
  // 搬进 IIFE 时没带过来，于是 ensureBanModal 一被调用就抛
  // ReferenceError: banModalEl is not defined —— 点了「封禁」什么都不出现。
  let banModalEl = null;
  let banTargetId = null;

    function ensureBanModal() {
      if (banModalEl) return banModalEl;
      banModalEl = document.createElement('div');
      banModalEl.className = 'ban-modal';
      banModalEl.id = 'banModal';
      banModalEl.innerHTML = `
        <div class="ban-box">
          <h3>封禁作者</h3>
          <div class="ban-label">类型</div>
          <div class="ban-options" id="banTypeOptions">
            <label class="ban-option"><input type="radio" name="banType" value="mute"> 禁言（禁止发言、上传等写操作）</label>
            <label class="ban-option"><input type="radio" name="banType" value="ban"> 封禁（禁止所有写操作）</label>
          </div>
          <div class="ban-label">时长</div>
          <div class="ban-durations" id="banDurationOptions">
            <label class="ban-option"><input type="radio" name="banDuration" value="3600000"> 1 小时</label>
            <label class="ban-option"><input type="radio" name="banDuration" value="21600000"> 6 小时</label>
            <label class="ban-option"><input type="radio" name="banDuration" value="86400000"> 1 天</label>
            <label class="ban-option"><input type="radio" name="banDuration" value="259200000"> 3 天</label>
            <label class="ban-option"><input type="radio" name="banDuration" value="604800000"> 7 天</label>
            <label class="ban-option" id="banPermOption" style="display:none;"><input type="radio" name="banDuration" value="permanent"> 永久封禁</label>
          </div>
          <div class="ban-error" id="banError"></div>
          <div class="ban-actions">
            <button type="button" class="rv-btn" id="banCancel">取消</button>
            <button type="button" class="rv-btn ban" id="banSubmit">提交</button>
          </div>
        </div>`;

      document.body.appendChild(banModalEl);

      banModalEl.querySelectorAll('.ban-option').forEach(function(label) {
        label.addEventListener('click', function() {
          const name = label.querySelector('input').name;
          banModalEl.querySelectorAll('input[name="' + name + '"]').forEach(function(inp) {
            inp.parentNode.classList.remove('checked');
          });
          label.classList.add('checked');
        });
      });

      banModalEl.addEventListener('click', function(e) {
        if (e.target === banModalEl) closeBanModal();
      });

      document.getElementById('banCancel').addEventListener('click', closeBanModal);
      document.getElementById('banSubmit').addEventListener('click', submitBan);
      return banModalEl;
    }

    function openBanModal(targetId, targetName) {
      ensureBanModal();
      banTargetId = targetId;
      banModalEl.querySelectorAll('input[type="radio"]').forEach(function(inp) {
        inp.checked = false;
        inp.parentNode.classList.remove('checked');
      });
      document.getElementById('banError').textContent = '';
      document.getElementById('banSubmit').disabled = false;
      document.getElementById('banSubmit').textContent = '提交';

      const permOpt = document.getElementById('banPermOption');
      if (permOpt) {
        const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        permOpt.style.display = (cu && cu.is_owner) ? '' : 'none';
      }
      banModalEl.classList.add('open');
    }

    function closeBanModal() {
      if (banModalEl) banModalEl.classList.remove('open');
      banTargetId = null;
    }

    async function submitBan() {
      if (!banTargetId) return;
      const typeEl = banModalEl.querySelector('input[name="banType"]:checked');
      const durEl = banModalEl.querySelector('input[name="banDuration"]:checked');
      const errEl = document.getElementById('banError');

      if (!typeEl) { errEl.textContent = '请选择类型'; return; }
      if (!durEl) { errEl.textContent = '请选择时长'; return; }

      const isPerm = durEl.value === 'permanent';
      if (isPerm && typeEl.value !== 'ban') {
        errEl.textContent = '永久封禁只能用于"封禁"';
        return;
      }

      const submitBtn = document.getElementById('banSubmit');
      submitBtn.disabled = true;
      submitBtn.textContent = '提交中…';
      errEl.textContent = '';

      try {
        const payload = { targetId: banTargetId, action: typeEl.value };
        if (isPerm) { payload.permanent = true; payload.durationMs = 0; }
        else { payload.durationMs = Number(durEl.value); }

        const r = await fetch('/api/moderation/punish-user', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await r.json();

        if (r.ok && data.success) {
          closeBanModal();
          if (data.applied) {
            const label = data.permanent ? '永久封禁' : (typeEl.value === 'mute' ? '禁言' : '封禁');
            await window.fw.ui.alert('已执行：' + label + '。', { type: 'success' });
            // 刷新当前视图。
            //
            // 原来这里裸调 loadReport() —— 它定义在 report.js 的作用域里，
            // 而本文件是独立 IIFE，根本没有这个绑定，执行到这里必然
            // 抛 ReferenceError。改成走 ctx.reload（app.js 注入的派发），
            // 不依赖任何别的模块的局部函数名。
            refreshCurrentView();
          } else {
            await window.fw.ui.alert(data.message || '已记录你的同意', { type: 'info' });
          }
        } else {
          errEl.textContent = (data && data.error) || '提交失败';
          submitBtn.disabled = false;
          submitBtn.textContent = '提交';
        }
      } catch (e) {
        errEl.textContent = '网络错误：' + e.message;
        submitBtn.disabled = false;
        submitBtn.textContent = '提交';
      }
    }

  /**
   * 刷新当前视图。
   *
   * 封禁入口有两个：举报详情页（#report=）和举报统计页（#stats）。
   * 两个页面要刷新的东西不一样，所以不能写死成"重新加载举报"——
   * 直接从当前 ctx 的视图状态判断。
   */
  function refreshCurrentView() {
    if (ctx.reportId && window.adminReviewReport) {
      window.adminReviewReport.loadReport();
      return;
    }
    if (ctx.statsMode && window.adminReviewStats) {
      window.adminReviewStats.loadStats();
      return;
    }
    if (typeof ctx.reload === 'function') ctx.reload();
  }

  window.adminReviewBan = {
    openBanModal: openBanModal,
    closeBanModal: closeBanModal,
  };
})();
