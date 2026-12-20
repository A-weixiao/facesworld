// 审核工作台：标签审核
//
// 从 admin/review.html 拆出。

(function () {
  'use strict';

  const R = window.adminReview;
  const ctx = R.ctx;
  const esc = R.esc;
  const STATUS_LABEL = R.STATUS_LABEL;
  const apiGet = R.apiGet;
  const apiPost = R.apiPost;
  const showError = R.showError;
  const showLoading = R.showLoading;
  const backLink = R.backLink;

    function loadTagReview() {
      ctx.contentEl.innerHTML = '<div class="rv-error">正在加载…</div>';
      return fetch('/api/review/tag-info?id=' + encodeURIComponent(ctx.tagReviewId), { credentials: 'same-origin' })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok) {
            ctx.contentEl.innerHTML = '<div class="rv-error">' + esc((res.data && res.data.error) || '加载失败') + '</div>';
            return;
          }
          if (res.data.forbidden) {
            ctx.contentEl.innerHTML = '<div class="rv-notice"><div class="rv-notice-title">无权限</div>你没有权限查看此标签审核。</div>';
            return;
          }
          renderTagReview(res.data);
        })
        .catch(function (e) {
          ctx.contentEl.innerHTML = '<div class="rv-error">网络错误：' + esc(e.message) + '</div>';
        });
    }

    function renderTagReview(info) {
      const statusMap = { pending: '待审核', approved: '已通过', rejected: '已拒绝' };

      let actionsHtml = '';
      if (info.canDecide) {
        actionsHtml =
          '<div class="rv-actions">' +
            '<button type="button" class="rv-btn approve" id="trApprove">通过</button>' +
            '<button type="button" class="rv-btn reject" id="trReject">拒绝</button>' +
          '</div>';
      } else if (info.status === 'approved') {
        actionsHtml = '<div class="rv-error">已通过。</div>';
      } else if (info.status === 'rejected') {
        actionsHtml = '<div class="rv-error">已被拒绝。' + (info.rejectReason ? '<br>原因：' + esc(info.rejectReason) : '') + '</div>';
      } else {
        actionsHtml = '<div class="rv-error">你没有权限审核。</div>';
      }

      ctx.contentEl.innerHTML =
        '<a class="rv-back-link" href="javascript:history.back()">← 返回列表</a>' +
        '<div class="rv-header">' +
          '<div class="rv-title">标签审核 · ' + esc(info.tag) + '</div>' +
          '<div class="rv-status ' + esc(info.status || '') + '">' + esc(statusMap[info.status] || info.status) + '</div>' +
        '</div>' +
        '<div class="report-meta">' +
          '页面：<strong>' + esc(info.pagePath) + '</strong><br>' +
          '申请者：<strong>' + esc(info.author || '未知') + '</strong>' +
        '</div>' +
        actionsHtml;

      const approveBtn = document.getElementById('trApprove');
      const rejectBtn = document.getElementById('trReject');
      if (approveBtn) approveBtn.addEventListener('click', function () { tagDecide('approve'); });
      if (rejectBtn) rejectBtn.addEventListener('click', function () { tagDecide('reject'); });
    }

    async function tagDecide(decision) {
      let reason = '';
      if (decision === 'reject') {
        const ok = await window.fw.ui.confirm('确定拒绝？', { type: 'warn' });
        if (!ok) return;
        const r = await window.fw.ui.prompt('拒绝原因（可选）', { placeholder: '例如：不符合标签规范', defaultValue: '' });
        if (r === null) return;
        reason = r;
      } else {
        const ok = await window.fw.ui.confirm('确定通过？标签将添加到该页面。', { type: 'warn' });
        if (!ok) return;
      }

      const allBtns = ctx.contentEl.querySelectorAll('.rv-btn');
      for (let i = 0; i < allBtns.length; i++) allBtns[i].disabled = true;

      try {
        const r = await fetch('/api/review/tag-decision', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: ctx.tagReviewId, decision: decision, reason: reason })
        });
        const data = await r.json();
        if (r.ok && data.success) {
          await window.fw.ui.alert(decision === 'approve' ? '已通过。' : '已拒绝。', { type: 'success' });
          loadTagReview();
        } else {
          await window.fw.ui.alert('操作失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
          for (let j = 0; j < allBtns.length; j++) allBtns[j].disabled = false;
        }
      } catch (e) {
        await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        for (let k = 0; k < allBtns.length; k++) allBtns[k].disabled = false;
      }
    }

  window.adminReviewTag = {
    loadTagReview: loadTagReview,
    tagDecide: tagDecide,
  };
})();
