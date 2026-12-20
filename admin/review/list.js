// 审核工作台：无目标时的列表页
//
// 从 admin/review.html 拆出。这是打开工作台、还没选具体条目时看到的那屏。

(function () {
  'use strict';

  const R = window.adminReview;
  const ctx = R.ctx;
  const esc = R.esc;
  const STATUS_LABEL = R.STATUS_LABEL;
  const apiGet = R.apiGet;
  const showError = R.showError;
  const showLoading = R.showLoading;

    function showList() {
      ctx.contentEl.innerHTML = '<div class="rv-error">正在加载…</div>';

      const apiUrl = '/api/review/list' + (ctx.reviewType ? '?type=' + ctx.reviewType : '');

      return fetch(apiUrl, { credentials: 'same-origin' })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(function(res) {
          if (!res.ok) {
            ctx.contentEl.innerHTML = '<div class="rv-notice"><div class="rv-notice-title">加载失败</div>' + esc((res.data && res.data.error) || '未知错误') + '</div>';
            return;
          }

          const drafts = res.data.drafts || [];
          const images = res.data.images || [];
          const reports = res.data.reports || [];
          const tags = res.data.tags || [];
          const downloads = res.data.downloads || [];

          let html = '';

          if (drafts.length) {
            html += '<div class="rv-list-section">' +
              '<div class="rv-list-section-title">草稿（' + drafts.length + '）</div>' +
              '<div class="rv-list">' +
                drafts.map(function(d) {
                  const authorHtml = d.author ? (typeof window.fw.displayName === 'function' ? window.fw.displayName(d.author, d.authorId) : esc(d.author)) : '';
                  return '<a class="rv-list-item" href="#path=' + encodeURIComponent(d.path) + '">' +
                    '<span class="rv-list-type draft">草稿</span>' +
                    '<span class="rv-list-title">' + esc(d.title) + '</span>' +
                    '<span class="rv-list-meta">' + (authorHtml ? authorHtml + '<br>' : '') + esc(fw.util.formatTime(d.createdAt)) + '</span>' +
                  '</a>';
                }).join('') +
              '</div>' +
            '</div>';
          }

          if (images.length) {
            html += '<div class="rv-list-section">' +
              '<div class="rv-list-section-title">图片（' + images.length + '）</div>' +
              '<div class="rv-list">' +
                images.map(function(d) {
                  const authorHtml = d.author ? (typeof window.fw.displayName === 'function' ? window.fw.displayName(d.author, d.authorId) : esc(d.author)) : '';
                  return '<a class="rv-list-item" href="#path=' + encodeURIComponent(d.path) + '">' +
                    '<span class="rv-list-type image">图片</span>' +
                    '<span class="rv-list-title">' + esc(d.title) + '</span>' +
                    '<span class="rv-list-meta">' + (authorHtml ? authorHtml + '<br>' : '') + esc(fw.util.formatTime(d.createdAt)) + '</span>' +
                  '</a>';
                }).join('') +
              '</div>' +
            '</div>';
          }

          if (tags.length) {
            html += '<div class="rv-list-section">' +
              '<div class="rv-list-section-title">标签（' + tags.length + '）</div>' +
              '<div class="rv-list">' +
                tags.map(function (t) {
                  return '<a class="rv-list-item" href="#tag=' + encodeURIComponent(t.id) + '">' +
                    '<span class="rv-list-type draft">标签</span>' +
                    '<span class="rv-list-title">' + esc(t.tag) + ' · ' + esc(t.page_path) + '</span>' +
                    '<span class="rv-list-meta">by ' + esc(t.author_name || '未知') + '<br>' + esc(fw.util.formatTime(t.created_at)) + '</span>' +
                  '</a>';
                }).join('') +
              '</div>' +
            '</div>';
          }

          if (downloads.length) {
            html += '<div class="rv-list-section">' +
              '<div class="rv-list-section-title">下载资源（' + downloads.length + '）</div>' +
              '<div class="rv-list">' +
                downloads.map(function(d) {
                  return '<a class="rv-list-item" href="#download=' + encodeURIComponent(d.id) + '">' +
                    '<span class="rv-list-type draft">资源</span>' +
                    '<span class="rv-list-title">' + esc(d.name) + ' (' + esc(d.version) + ')</span>' +
                    '<span class="rv-list-meta">' + esc(d.pluginType === 'internal' ? '站内插件' : '外部文件') + '<br>' + esc(fw.util.formatTime(d.createdAt)) + '</span>' +
                  '</a>';
                }).join('') +
              '</div>' +
            '</div>';
          }

          if (reports.length) {
            html += '<div class="rv-list-section">' +
              '<div class="rv-list-section-title">举报（' + reports.length + '）</div>' +
              '<div class="rv-list">' +
                reports.map(function(r) {
                  return '<a class="rv-list-item" href="#report=' + encodeURIComponent(r.id) + '">' +
                    '<span class="rv-list-type report">举报</span>' +
                    '<span class="rv-list-title">' + esc(r.reason) + ' · ' + esc(r.path) + '</span>' +
                    '<span class="rv-list-meta">by ' + esc(r.reporter || '未知') + '<br>' + esc(fw.util.formatTime(r.createdAt)) + '</span>' +
                  '</a>';
                }).join('') +
              '</div>' +
            '</div>';
          }

          if (!html) {
            html = '<div class="rv-list-empty">暂无待审核项</div>';
          }

          let topBar = '';
          if (!ctx.reviewType) {
            topBar = '<div class="rv-stats-link-wrap">' +
              '<a class="rv-stats-link" href="#stats">举报统计</a> ' +
              '<a class="rv-stats-link" href="#logs">操作日志</a> ' +
              '<a class="rv-stats-link" href="#errors">错误日志</a>' +
            '</div>';
          }

          ctx.contentEl.innerHTML = topBar + html;
        })
        .catch(function(e) {
          ctx.contentEl.innerHTML = '<div class="rv-notice"><div class="rv-notice-title">网络错误</div>' + esc(e.message) + '</div>';
        });
    }

  window.adminReviewList = {
    showList: showList,
  };
})();
