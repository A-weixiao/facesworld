// 审核工作台：三种只读视图（统计 / 操作日志 / 错误日志）
//
// 从 admin/review.html 拆出。这三者共同点是"只读 + 列表渲染"，
// 与需要操作按钮的审核条目不是一回事，所以放在一起。

(function () {
  'use strict';

  const R = window.adminReview;
  const ctx = R.ctx;
  const esc = R.esc;
  const escapeAttr = R.escapeAttr;
  const STATUS_LABEL = R.STATUS_LABEL;
  const apiGet = R.apiGet;
  const showError = R.showError;
  const showLoading = R.showLoading;
  const backLink = R.backLink;
  const relativeTime = R.relativeTime;

    function loadStats() {
      ctx.contentEl.innerHTML = '<div class="rv-error">正在加载…</div>';
      return fetch('/api/moderation/report-stats', { credentials: 'same-origin' })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(function(res) {
          if (!res.ok) {
            ctx.contentEl.innerHTML = '<div class="rv-notice"><div class="rv-notice-title">加载失败</div>' + esc((res.data && res.data.error) || '未知错误') + '</div>';
            return;
          }
          renderStats(res.data.stats || []);
        })
        .catch(function(e) {
          ctx.contentEl.innerHTML = '<div class="rv-error">网络错误：' + esc(e.message) + '</div>';
        });
    }

    function renderStats(stats) {
      const head =
        '<a class="rv-back-link" href="javascript:history.back()">← 返回列表</a>' +
        '<div class="rv-header">' +
          '<div class="rv-title">举报统计</div>' +
          '<div class="rv-status">按被举报次数排序</div>' +
        '</div>' +
        '<div class="rv-stats-hint">用于识别反复违规的用户。被举报次数多但都"已忽略"，可能只是争议内容；被举报次数多且"已删除"占比高，是升级处置的主要依据。</div>';

      if (!stats.length) {
        ctx.contentEl.innerHTML = head + '<div class="rv-list-empty">暂无举报记录</div>';
        return;
      }

      const rowsHtml = stats.map(function (s) {
        const nameHtml = s.deleted
          ? '<span class="deleted-user">' + esc(s.usernameSnapshot || 'de-registered') + '</span>'
          : (function () {
              let h = esc(s.username);
              if (s.isOwner) h += '<span class="role-tag owner">站长</span>';
              else if (s.isAdmin) h += '<span class="role-tag admin">管理员</span>';
              return h;
            })();

        const timeRange = (s.firstAt && s.lastAt && s.firstAt !== s.lastAt)
          ? fw.util.formatTime(s.firstAt) + ' ~ ' + fw.util.formatTime(s.lastAt)
          : fw.util.formatTime(s.lastAt || s.firstAt || 0);

        const nameLink = s.deleted
          ? nameHtml
          : '<a href="/users/' + encodeURIComponent(s.username) + '" target="_blank" rel="noopener" class="rv-stat-name-link">' + nameHtml + '</a>';

        const banBtn = (!s.deleted && !s.isOwner)
          ? '<button type="button" class="rv-btn ban rv-stat-ban" data-id="' + s.authorId + '" data-name="' + escapeAttr(s.username || '') + '">封禁</button>'
          : '';

        return '<div class="rv-stat-item">' +
          '<div class="rv-stat-main">' +
            '<div class="rv-stat-name">' + nameLink + '</div>' +
            '<div class="rv-stat-meta">' +
              '共 <strong>' + s.total + '</strong> 次举报 · ' +
              '待处理 ' + s.pending + ' · ' +
              '已删除 ' + s.deletedCount + ' · ' +
              '已忽略 ' + s.ignored +
              '<br><span style="color:var(--text-muted);font-size:0.72rem;">' + esc(timeRange) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="rv-stat-actions">' + banBtn + '</div>' +
        '</div>';
      }).join('');

      ctx.contentEl.innerHTML = head + '<div class="rv-stats-list">' + rowsHtml + '</div>';

      ctx.contentEl.querySelectorAll('.rv-stat-ban').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const id = Number(this.getAttribute('data-id'));
          const name = this.getAttribute('data-name');
          if (!id) return;
          openBanModal(id, name);
        });
      });
    }

    function loadLogs() {
      ctx.contentEl.innerHTML = '<div class="rv-error">正在加载…</div>';
      return fetch('/api/moderation/logs?limit=200', { credentials: 'same-origin' })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok) {
            ctx.contentEl.innerHTML = '<div class="rv-notice"><div class="rv-notice-title">加载失败</div>' + esc((res.data && res.data.error) || '未知错误') + '</div>';
            return;
          }
          renderLogs(res.data.logs || []);
        })
        .catch(function (e) {
          ctx.contentEl.innerHTML = '<div class="rv-error">网络错误：' + esc(e.message) + '</div>';
        });
    }

    function renderLogs(logs) {
      const head =
        '<a class="rv-back-link" href="javascript:history.back()">← 返回列表</a>' +
        '<div class="rv-header">' +
          '<div class="rv-title">操作日志</div>' +
          '<div class="rv-status">最近 ' + logs.length + ' 条</div>' +
        '</div>';

      if (!logs.length) {
        ctx.contentEl.innerHTML = head + '<div class="rv-list-empty">暂无记录</div>';
        return;
      }

      const rowsHtml = logs.map(function (log) {
        const dt = fw.util.formatTime(log.createdAt);
        const targetHtml = log.targetName ? ' → ' + esc(log.targetName) : (log.targetId ? ' → ' + esc(log.targetId) : '');

        let detailHtml = '';
        if (log.details) {
          const parts = [];
          if (log.details.reason) parts.push('原因：' + log.details.reason);
          if (log.details.durationMs != null) {
            const ms = log.details.durationMs;
            const h = Math.round(ms / 3600000);
            parts.push('时长：' + (h >= 24 ? Math.round(h / 24) + ' 天' : h + ' 小时'));
          }
          if (log.details.permanent) parts.push('（永久）');
          if (parts.length) detailHtml = '<div class="log-detail">' + esc(parts.join(' · ')) + '</div>';
        }

        return '<div class="rv-stat-item">' +
          '<div class="rv-stat-main">' +
            '<div class="rv-stat-name">' +
              '<strong>' + esc(log.actorName) + '</strong> · ' + esc(log.actionLabel) + targetHtml +
            '</div>' +
            '<div class="rv-stat-meta">' +
              '<span style="color:var(--text-muted);font-size:0.72rem;">' + esc(dt) + '</span>' +
            '</div>' +
            detailHtml +
          '</div>' +
        '</div>';
      }).join('');

      ctx.contentEl.innerHTML = head + '<div class="rv-stats-list">' + rowsHtml + '</div>';
    }

    function loadErrors() {
      ctx.contentEl.innerHTML = '<div class="rv-error">正在加载…</div>';
      return fetch('/api/meta/logs?limit=100', { credentials: 'same-origin' })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok) {
            ctx.contentEl.innerHTML = '<div class="rv-notice"><div class="rv-notice-title">加载失败</div>' + esc((res.data && res.data.error) || '未知错误') + '</div>';
            return;
          }
          renderErrors(res.data.logs || [], res.data.stats || []);
        })
        .catch(function (e) {
          ctx.contentEl.innerHTML = '<div class="rv-error">网络错误：' + esc(e.message) + '</div>';
        });
    }

    function renderErrors(logs, stats) {
      const head =
        '<a class="rv-back-link" href="javascript:history.back()">← 返回列表</a>' +
        '<div class="rv-header">' +
          '<div class="rv-title">错误日志</div>' +
          '<div class="rv-status">最近 ' + logs.length + ' 条</div>' +
        '</div>';

      let statsHtml = '';
      if (stats.length) {
        statsHtml = '<div class="rv-stats-hint">最近 24 小时：' + stats.map(function (s) { return esc(s.source) + ' × ' + s.count; }).join(' · ') + '</div>';
      }

      if (!logs.length) {
        ctx.contentEl.innerHTML = head + statsHtml + '<div class="rv-list-empty">暂无记录</div>';
        return;
      }

      const rowsHtml = logs.map(function (log) {
        const dt = fw.util.formatTime(log.createdAt);
        const ctxText = log.context ? (typeof log.context === 'string' ? log.context : JSON.stringify(log.context)) : '';
        return '<div class="rv-stat-item">' +
          '<div class="rv-stat-main">' +
            '<div class="rv-stat-name">' + esc(log.source) + '</div>' +
            '<div class="rv-stat-meta">' + esc(log.message) + '</div>' +
            (ctxText ? '<div class="log-detail">' + esc(ctxText) + '</div>' : '') +
            '<div class="rv-stat-meta" style="color:var(--text-muted);font-size:0.72rem;">' + esc(dt) + '</div>' +
          '</div>' +
        '</div>';
      }).join('');

      ctx.contentEl.innerHTML = head + statsHtml + '<div class="rv-stats-list">' + rowsHtml + '</div>';
    }

  window.adminReviewStats = {
    loadStats: loadStats,
    loadLogs: loadLogs,
    loadErrors: loadErrors,
  };
})();
