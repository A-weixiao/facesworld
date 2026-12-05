// 子模块：修订历史
// 挂载于 window.fw.pageActions.history
// 依赖 ctx：record / pagePath / esc / closeAllBlocks

(function () {
  'use strict';
  window.fw = window.fw || {};
  window.fw.pageActions = window.fw.pageActions || {};

  function register(ctx) {
    const fw = window.fw;
    const record = ctx.record;
    const pagePath = ctx.pagePath;
    const esc = ctx.esc;
    const closeAllBlocks = ctx.closeAllBlocks;

    // 页面未收录到索引时不查询历史
    if (!record || record._isEmpty) return;

    const btn = document.getElementById('paHistory');
    const panel = document.getElementById('paHistoryPanel');
    if (!btn || !panel) return;

    let loaded = false;

    function formatTime(iso) {
      if (!iso) return '';
      const d = new Date(iso);
      const pad = function (n) {
        return String(n).padStart(2, '0');
      };
      return (
        d.getFullYear() +
        '-' +
        pad(d.getMonth() + 1) +
        '-' +
        pad(d.getDate()) +
        ' ' +
        pad(d.getHours()) +
        ':' +
        pad(d.getMinutes())
      );
    }

    function renderList(revisions) {
      if (!revisions.length) {
        panel.innerHTML =
          '<div class="backlinks-title">修订历史</div>' +
          '<div class="backlinks-empty">还没有历史记录</div>';
        return;
      }

      // 回滚权限：作者本人或站长
      const cu = fw.getCurrentUser && fw.getCurrentUser();
      const isAuthor = cu && record.authorId != null && record.authorId === cu.id;
      const isOwner = cu && cu.is_owner === true;
      const canRevert = isAuthor || isOwner;

      // 当前版本为列表首项（最新）
      const currentSha = revisions[0].sha;

      panel.innerHTML =
        '<div class="backlinks-title">修订历史（' +
        revisions.length +
        '）</div>' +
        '<ul class="history-list">' +
        revisions
          .map(function (r, i) {
            const isCurrent = r.sha === currentSha;
            const authorHtml = r.user ? esc(r.user) : '<span class="deleted-user">系统</span>';
            return (
              '<li class="history-item' +
              (isCurrent ? ' is-current' : '') +
              '">' +
              '<div class="history-head">' +
              '<span class="history-time">' +
              esc(formatTime(r.committedAt)) +
              '</span>' +
              '<span class="history-user">' +
              authorHtml +
              '</span>' +
              (isCurrent ? '<span class="history-badge">当前版本</span>' : '') +
              '</div>' +
              '<div class="history-action">' +
              esc(r.action || '') +
              '</div>' +
              '<div class="history-ops">' +
              '<button type="button" class="history-view-btn" data-sha="' +
              esc(r.sha) +
              '">查看</button>' +
              (canRevert && !isCurrent
                ? '<button type="button" class="history-revert-btn" data-sha="' +
                  esc(r.sha) +
                  '" data-index="' +
                  i +
                  '">回滚到此版本</button>'
                : '') +
              '</div>' +
              '</li>'
            );
          })
          .join('') +
        '</ul>';

      panel.querySelectorAll('.history-view-btn').forEach(function (b) {
        b.addEventListener('click', function () {
          openViewModal(b.getAttribute('data-sha'), revisions);
        });
      });

      panel.querySelectorAll('.history-revert-btn').forEach(function (b) {
        b.addEventListener('click', async function () {
          const sha = b.getAttribute('data-sha');
          const idx = Number(b.getAttribute('data-index'));
          const rev = revisions[idx] || {};
          const ok = await fw.ui.confirm(
            '将页面回滚到 ' +
              formatTime(rev.committedAt) +
              ' 的版本？\n\n' +
              '这会创建一个新的"回滚"提交，当前版本不会丢失。',
            { title: '回滚', type: 'warn' },
          );
          if (!ok) return;

          b.disabled = true;
          b.textContent = '回滚中…';

          try {
            const resp = await fetch('/api/page/revert', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: pagePath, sha: sha }),
            });
            const data = await resp.json();
            if (resp.ok && data.success) {
              await fw.ui.alert('已回滚到 ' + data.revertedTo + '。\n\n页面将刷新。', {
                type: 'success',
              });
              location.reload();
              return;
            }
            await fw.ui.alert('回滚失败：' + ((data && data.error) || '未知错误'), {
              type: 'error',
            });
            b.disabled = false;
            b.textContent = '回滚到此版本';
          } catch (e) {
            await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
            b.disabled = false;
            b.textContent = '回滚到此版本';
          }
        });
      });
    }

    // 版本内容预览弹窗
    function openViewModal(sha, _revisions) {
      const old = document.getElementById('paHistoryViewModal');
      if (old) old.parentNode.removeChild(old);

      const overlay = document.createElement('div');
      overlay.className = 'ui-modal';
      overlay.id = 'paHistoryViewModal';
      overlay.innerHTML =
        '<div class="ui-modal-box" style="max-width:900px;">' +
        '<div class="ui-modal-title">版本 ' +
        esc(sha.slice(0, 7)) +
        '</div>' +
        '<div class="history-view-content" id="paHistoryViewContent">正在加载…</div>' +
        '<div class="ui-modal-actions">' +
        '<button type="button" class="ui-modal-btn" id="paHistoryViewClose">关闭</button>' +
        '</div>' +
        '</div>';

      document.body.appendChild(overlay);
      requestAnimationFrame(function () {
        overlay.classList.add('show');
      });

      function close() {
        overlay.classList.remove('show');
        setTimeout(function () {
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        }, 200);
      }

      document.getElementById('paHistoryViewClose').addEventListener('click', close);
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) close();
      });

      (async function () {
        const box = document.getElementById('paHistoryViewContent');
        try {
          const resp = await fetch(
            '/api/page/revision-content?path=' +
              encodeURIComponent(pagePath) +
              '&sha=' +
              encodeURIComponent(sha),
            { credentials: 'same-origin' },
          );
          const data = await resp.json();
          if (resp.ok && typeof data.content === 'string') {
            const pre = document.createElement('pre');
            pre.className = 'history-view-pre';
            pre.textContent = data.content;
            box.innerHTML = '';
            box.appendChild(pre);
          } else {
            box.textContent = '加载失败：' + ((data && data.error) || '未知错误');
          }
        } catch (e) {
          box.textContent = '网络错误：' + e.message;
        }
      })();
    }

    btn.addEventListener('click', function () {
      const willOpen = panel.hidden;
      closeAllBlocks('paHistoryPanel');
      if (!willOpen) {
        panel.hidden = true;
        return;
      }
      panel.hidden = false;
      if (loaded) return;

      panel.innerHTML =
        '<div class="backlinks-title">修订历史</div>' +
        '<div class="backlinks-loading">正在加载…</div>';

      (async function () {
        try {
          const resp = await fetch('/api/page/history?path=' + encodeURIComponent(pagePath), {
            credentials: 'same-origin',
          });
          const data = await resp.json();
          if (!resp.ok) {
            panel.innerHTML =
              '<div class="backlinks-title">修订历史</div>' +
              '<div class="backlinks-error">加载失败：' +
              esc((data && data.error) || '未知错误') +
              '</div>';
            return;
          }
          renderList(data.revisions || []);
          loaded = true;
        } catch (e) {
          panel.innerHTML =
            '<div class="backlinks-title">修订历史</div>' +
            '<div class="backlinks-error">网络错误：' +
            esc(e.message) +
            '</div>';
        }
      })();
    });
  }

  window.fw.pageActions.history = { register: register };
})();
