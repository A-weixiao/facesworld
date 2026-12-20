// 审核工作台：举报处理
//
// 从 admin/review.html 拆出。
//
// 注意命名：loadReport / renderReport 里的 "Report" 指的是**举报**
// （/api/moderation/report-info），不是"审核报告"。这是历史命名，拆模块时按实际
// 职责归到这里，而不是按名字放进草稿模块。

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

    function loadReport() {
      ctx.contentEl.innerHTML = '<div class="rv-error">正在加载…</div>';
      return fetch('/api/moderation/report-info?id=' + encodeURIComponent(ctx.reportId), { credentials: 'same-origin' })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(function(res) {
          if (!res.ok) {
            ctx.contentEl.innerHTML = '<div class="rv-error">' + esc((res.data && res.data.error) || '加载失败') + '</div>';
            return;
          }
          if (res.data.forbidden) {
            ctx.contentEl.innerHTML = '<div class="rv-notice"><div class="rv-notice-title">无权限</div>你没有权限查看此举报。</div>';
            return;
          }
          renderReport(res.data);
        })
        .catch(function(e) {
          ctx.contentEl.innerHTML = '<div class="rv-error">网络错误：' + esc(e.message) + '</div>';
        });
    }

    function renderReport(info) {
      const comment = info.comment;
      let commentHtml = '';
      if (comment) {
        const authorHtml = comment.author
          ? (typeof window.fw.displayName === 'function'
              ? window.fw.displayName(comment.author, comment.authorId)
              : esc(comment.author))
          : '<span class="deleted-user">de-registered</span>';

        const contentHtml = (typeof window.fw.renderUserContent === 'function')
          ? window.fw.renderUserContent(comment.content)
          : esc(comment.content);

        commentHtml =
          '<div class="report-comment">' +
            '<div class="report-comment-head">' + authorHtml + '<span class="report-comment-date">' + esc(comment.date || '') + '</span></div>' +
            '<div class="report-comment-body">' + contentHtml + '</div>' +
          '</div>';
      } else {
        commentHtml = '<div class="rv-error">评论已被删除</div>';
      }

      let actionsHtml = '';
      if (info.canDecide) {
        const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        const canBan = comment && comment.authorId != null && cu && comment.authorId !== cu.id;

        actionsHtml =
          '<div class="rv-actions">' +
            '<button type="button" class="rv-btn reject" id="rpDelete">删除评论</button>' +
            '<button type="button" class="rv-btn" id="rpIgnore">忽略举报</button>' +
            (canBan ? '<button type="button" class="rv-btn ban" id="rpBan">封禁作者</button>' : '') +
          '</div>';
      } else if (info.status === 'deleted') {
        actionsHtml = '<div class="rv-error">评论已被删除。</div>';
      } else if (info.status === 'ignored') {
        actionsHtml = '<div class="rv-error">举报已被忽略。</div>';
      }

      ctx.contentEl.innerHTML =
        '<a class="rv-back-link" href="javascript:history.back()">← 返回列表</a>' +
        '<div class="rv-header">' +
          '<div class="rv-title">举报 · ' + esc(info.reason) + '</div>' +
          '<div class="rv-status">' + esc(info.path) + '</div>' +
        '</div>' +
        '<div class="report-meta">' +
          '举报人：<strong>' + esc(info.reporter || '未知') + '</strong>' +
          (info.note ? '<br>备注：' + esc(info.note) : '') +
        '</div>' +
        commentHtml +
        actionsHtml;

      const delBtn = document.getElementById('rpDelete');
      const ignBtn = document.getElementById('rpIgnore');
      const banBtn = document.getElementById('rpBan');
      if (delBtn) delBtn.addEventListener('click', function() { reportDecide('delete'); });
      if (ignBtn) ignBtn.addEventListener('click', function() { reportDecide('ignore'); });
      if (banBtn) banBtn.addEventListener('click', function() {
        openBanModal(comment.authorId, comment.author);
      });
    }

    async function reportDecide(decision) {
      const label = decision === 'delete' ? '删除评论' : '忽略举报';
      const ok = await window.fw.ui.confirm(decision === 'delete' ? '确定删除该评论？此操作不可撤销。' : '确定忽略这条举报？', { type: decision === 'delete' ? 'danger' : 'warn' });
      if (!ok) return;

      const btns = ctx.contentEl.querySelectorAll('.rv-btn');
      for (let i = 0; i < btns.length; i++) btns[i].disabled = true;

      try {
        const r = await fetch('/api/moderation/report-decision', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: ctx.reportId, decision: decision })
        });
        const data = await r.json();
        if (r.ok && data.success) {
          await window.fw.ui.alert('已' + label + '。', { type: 'success' });
          loadReport();
        } else {
          await window.fw.ui.alert('操作失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
          for (let j = 0; j < btns.length; j++) btns[j].disabled = false;
        }
      } catch (e) {
        await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        for (let k = 0; k < btns.length; k++) btns[k].disabled = false;
      }
    }

  window.adminReviewReport = {
    loadReport: loadReport,
    reportDecide: reportDecide,
  };
})();
