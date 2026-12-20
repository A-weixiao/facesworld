// 审核工作台：资源（下载中心）审核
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

    function loadDownload() {
      ctx.contentEl.innerHTML = '<div class="rv-error">正在加载…</div>';
      // includePending=1：审核员要看的是待审资源，而 /api/downloads/info
      // 默认只返回已上架的记录（没有这个参数时待审资源一律 404）。
      // 服务端只对管理员/站长放行这个参数，普通用户带了也无效。
      return fetch('/api/downloads/info?includePending=1&id=' + encodeURIComponent(ctx.downloadId), { credentials: 'same-origin' })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok) {
            ctx.contentEl.innerHTML = '<div class="rv-error">' + esc((res.data && res.data.error) || '加载失败') + '</div>';
            return;
          }
          renderDownload(res.data.record);
        })
        .catch(function (e) {
          ctx.contentEl.innerHTML = '<div class="rv-error">网络错误：' + esc(e.message) + '</div>';
        });
    }

    function renderDownload(record) {
      let depsHtml = '';
      if (record.dependencies && record.dependencies.length) {
        depsHtml = '<div style="margin-top:10px; font-size:0.85rem;"><strong>依赖：</strong>' +
          record.dependencies.map(function(d){ return esc(d.name) + (d.type==='optional'?'(可选)':'(必须)'); }).join('、') + '</div>';
      }

      const isPlugin = record.plugin_type === 'internal';
      const typeBadge = isPlugin ? '<span style="color:#7aa0c8;">[站内插件]</span>' : '<span style="color:#50c878;">[外部下载]</span>';

      // 状态徽章跟着记录的真实状态走。
      // 原先是写死的「待审核」—— 审核完再打开这一页，顶部仍写着待审核，
      // 按钮也还在，容易让人以为刚才是没生效或者又被提交了一次。
      const dlStatus = record.status || 'pending';
      const dlStatusLabel = STATUS_LABEL[dlStatus] || dlStatus;
      const dlStatusCls = dlStatus === 'approved' ? 'approved' : dlStatus === 'rejected' ? 'rejected' : 'pending';

      // 只有待审的才给通过/拒绝按钮；其余状态用一行说明代替
      let dlActionsHtml = '';
      if (dlStatus === 'pending') {
        dlActionsHtml =
          '<div class="rv-actions">' +
            '<button type="button" class="rv-btn approve" id="dlApprove">通过</button>' +
            '<button type="button" class="rv-btn reject" id="dlReject">拒绝</button>' +
          '</div>';
      } else if (dlStatus === 'approved') {
        dlActionsHtml = '<div class="rv-error">已通过审核。</div>';
      } else if (dlStatus === 'rejected') {
        dlActionsHtml = '<div class="rv-error">已被拒绝。</div>';
      }

      ctx.contentEl.innerHTML =
        '<a class="rv-back-link" href="javascript:history.back()">← 返回列表</a>' +
        '<div class="rv-header">' +
          '<div class="rv-title">' + typeBadge + ' ' + esc(record.name) + ' (' + esc(record.version) + ')</div>' +
          '<div class="rv-status ' + dlStatusCls + '">' + esc(dlStatusLabel) + '</div>' +
        '</div>' +
        '<div class="report-meta" style="margin-bottom:20px;">' +
          '<strong>介绍：</strong><br>' + window.fw.renderMarkdown(record.text_intro || '(无)') +
          depsHtml +
          '<br><strong>许可证：</strong>' + esc(record.text_license || '未填写') +
          '<br><strong>源文件：</strong>' + (record.source_code_url ? '<a href="'+esc(record.source_code_url)+'" target="_blank">点击查看</a>' : '无') +
        '</div>' +
        dlActionsHtml;

      const approveBtn = document.getElementById('dlApprove');
      const rejectBtn = document.getElementById('dlReject');
      if (approveBtn) approveBtn.onclick = function() { decideDownload('approve'); };
      if (rejectBtn) rejectBtn.onclick = function() { decideDownload('reject'); };
    }

    async function decideDownload(decision) {
      const ok = await window.fw.ui.confirm(decision === 'approve' ? '确定通过该资源？' : '确定拒绝该资源？', { type: decision==='approve'?'info':'warn' });
      if (!ok) return;

      const btns = ctx.contentEl.querySelectorAll('.rv-btn');
      for (let i = 0; i < btns.length; i++) btns[i].disabled = true;

      try {
        const r = await fetch('/api/downloads/review', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: ctx.downloadId, decision: decision })
        });
        const data = await r.json();
        if (r.ok && data.success) {
          await window.fw.ui.alert('操作成功。', { type: 'success' });
          loadDownload();
        } else {
          await window.fw.ui.alert('操作失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
          for (let j = 0; j < btns.length; j++) btns[j].disabled = false;
        }
      } catch (e) {
        await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        for (let k = 0; k < btns.length; k++) btns[k].disabled = false;
      }
    }

  window.adminReviewDownload = {
    loadDownload: loadDownload,
    decideDownload: decideDownload,
  };
})();
