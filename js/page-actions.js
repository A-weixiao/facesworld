// 页面底部工具卡片：编辑 / 讨论 / 评分 / 反向链接 / 作者 / 展示源代码
// 依赖：core.js / account.js（提供 fw.esc 等）、同目录 page-actions/ 下三个子模块
// 流程：location.pathname → /xxx.html → 查 /api/pages?path=
//       D1 里找不到记录时静默退出（用于用户页 / 讨论页 / 搜索页等）

(function M9_pageActions() {
  'use strict';

  const esc = window.fw.esc;
  const escapeAttr = window.fw.escapeAttr;

  let pagePath = location.pathname;
  if (pagePath === '/' || pagePath === '') {
    pagePath = '/index.html';
  } else if (!/\.html?$/i.test(pagePath)) {
    pagePath = pagePath + '.html';
  }

  const isDraft = /^\/drafts\//.test(pagePath);
  const fetchUrl = isDraft
    ? '/api/draft-meta?path=' + encodeURIComponent(pagePath.replace(/^\//, ''))
    : '/api/pages?path=' + encodeURIComponent(pagePath);

  fetch(fetchUrl)
    .then(function(r) { return r.json(); })
    .then(function(resp) {
      const record = isDraft ? (resp && resp.record) : (resp && resp.page);
      if (!record) return;

      const container = document.querySelector('.page-container');
      if (!container) return;

      const forumUrl = '/forum#path=' + encodeURIComponent(pagePath);
      const draftHide = isDraft ? ' hidden' : '';

      const cardsHtml = `
        <div class="page-action-cards${isDraft ? ' draft-mode' : ''}">
          <button type="button" class="page-action-card" id="paRate">评分</button>
          <button type="button" class="page-action-card" id="paEdit"${draftHide}>编辑</button>
          <button type="button" class="page-action-card" id="paAuthor">作者</button>
          <a href="${esc(forumUrl)}" class="page-action-card"${draftHide}>讨论</a>
          <button type="button" class="page-action-card" id="paBacklinks"${draftHide}>反向链接</button>
          <button type="button" class="page-action-card" id="paSource"${draftHide}>展示源代码</button>
          ${isDraft ? '<button type="button" class="page-action-card" id="paSourceEdit">编辑源代码</button>' : ''}
        </div>`;

      const html = cardsHtml + `
        <div class="page-rate-panel" id="paRatePanel" hidden>
          <div class="rate-row">
            <div class="rate-score" id="paRateScore">…</div>
            <button type="button" class="rate-btn" id="paRateUp" title="+1">+</button>
            <button type="button" class="rate-btn" id="paRateDown" title="-1">−</button>
            <button type="button" class="rate-btn" id="paRateNone" title="取消评分">✕</button>
          </div>
          <div class="rate-raters-toggle" id="paRateRatersToggle">+ 为此页评分的人（0）</div>
          <div class="rate-raters" id="paRateRaters" hidden></div>
        </div>
        <div class="page-backlinks-panel" id="paBacklinksPanel" hidden></div>
        <div class="page-edit-panel" id="paEditPanel" hidden>
          <button type="button" class="page-edit-action" id="paEditInSandbox">在沙盒站内编辑</button>
          <button type="button" class="page-edit-action" id="paAdminOptions">管理员选项</button>
          <button type="button" class="page-edit-action danger" id="paAuthorArchive">移至旧页面</button>
        </div>
        <div class="page-admin-panel" id="paAdminPanel" hidden>
          <button type="button" class="page-admin-action" id="paMoveToTrimmed">移至保留页面</button>
          <button type="button" class="page-admin-action" id="paMoveToOld">移至旧页面</button>
          <button type="button" class="page-admin-action" id="paAllowMove">允许移动</button>
          <button type="button" class="page-admin-action danger" id="paDeleteForever">删除页面</button>
        </div>
        <div class="page-author-block" id="paAuthorBlock" hidden></div>
        <div class="page-source-block" id="paSourceBlock" hidden>
          <div class="page-source-header">
            <span>页面源代码</span>
            <div class="page-source-actions">
              <button type="button" class="page-source-copy" id="paSourceCopy">复制</button>
              <button type="button" class="page-source-close" id="paSourceClose">✕</button>
            </div>
          </div>
          <pre class="page-source-pre" id="paSourcePre">正在加载…</pre>
        </div>
        <div class="auth-modal" id="paCoauthorModal" hidden>
          <div class="auth-box">
            <h3>添加共同创作者</h3>
            <div class="auth-row">
              <input type="text" id="paCoauthorInput" placeholder="用户名 或 用户 ID" autocomplete="off">
            </div>
            <div class="auth-row">
              <input type="text" id="paCoauthorLabel" placeholder="自定义标签（2-5 字）" autocomplete="off" maxlength="10">
            </div>
            <div class="auth-error" id="paCoauthorError"></div>
            <div class="auth-actions">
              <button type="button" class="acc-btn" id="paCoauthorCancel">取消</button>
              <button type="button" class="acc-btn primary" id="paCoauthorSubmit">添加</button>
            </div>
          </div>
        </div>`;

      container.insertAdjacentHTML('beforeend', html);

      (function injectExtraEditActions() {
        const extra = window.fw.pageExtraEditActions;
        if (!Array.isArray(extra) || !extra.length) return;
        const panel = document.getElementById('paEditPanel');
        if (!panel) return;

        const dangerBtn = panel.querySelector('.page-edit-action.danger');
        const insertBefore = dangerBtn || null;

        extra.forEach(function(action) {
          if (!action || !action.id || !action.label) return;
          if (document.getElementById(action.id)) return;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'page-edit-action' + (action.danger ? ' danger' : '');
          btn.id = action.id;
          btn.textContent = action.label;
          panel.insertBefore(btn, insertBefore);
        });
      })();

      function closeAllBlocks(exceptId) {
        ['paEditPanel', 'paAdminPanel', 'paAuthorBlock', 'paSourceBlock',
         'paRatePanel', 'paBacklinksPanel'].forEach(function(id) {
          if (id === exceptId) return;
          const el = document.getElementById(id);
          if (el) el.hidden = true;
        });
      }

      // 派发到各子模块
      const ctx = {
        container: container,
        record: record,
        pagePath: pagePath,
        esc: esc,
        escapeAttr: escapeAttr,
        closeAllBlocks: closeAllBlocks
      };
      if (window.fw.pageActions) {
        if (window.fw.pageActions.author) window.fw.pageActions.author.register(ctx);
        if (window.fw.pageActions.source) window.fw.pageActions.source.register(ctx);
        if (window.fw.pageActions.rating) window.fw.pageActions.rating.register(ctx);
      }

      // 编辑按钮
      const editBtn = document.getElementById('paEdit');
      const editPanel = document.getElementById('paEditPanel');

      editBtn.addEventListener('click', async function() {
        const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) {
          if (window.fw.openAuth) window.fw.openAuth('login');
          return;
        }
        const isAuthor = record.authorId != null && record.authorId === cu.id;
        const isOwner = cu.is_owner === true;
        if (!isAuthor && !isOwner) {
          await window.fw.ui.alert('只有页面作者本人或站长可以编辑此页面。', { type: 'warn' });
          return;
        }
        const willOpen = editPanel.hidden;
        closeAllBlocks('paEditPanel');
        editPanel.hidden = !willOpen;
      });

      const editInSandboxBtn = document.getElementById('paEditInSandbox');
      if (editInSandboxBtn) {
        editInSandboxBtn.addEventListener('click', async function() {
          editInSandboxBtn.disabled = true;
          const oldText = editInSandboxBtn.textContent;
          editInSandboxBtn.textContent = '创建副本中…';

          try {
            const r = await fetch('/api/edit-copy', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: pagePath })
            });
            const data = await r.json();

            if (r.ok && data.success) {
              await window.fw.ui.alert(
                '副本已创建。\n\n即将跳转到沙盒站——副本会出现在草稿列表中。\n\n编辑完成后点"提交审核"即可发布。',
                { type: 'success' }
              );
              location.href = '/sandbox.html';
              return;
            }

            await window.fw.ui.alert(
              '创建副本失败：' + ((data && data.error) || '未知错误'),
              { type: 'error' }
            );
          } catch (e) {
            await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          }

          editInSandboxBtn.disabled = false;
          editInSandboxBtn.textContent = oldText;
        });
      }

      // 归档按钮
      const authorArchiveBtn = document.getElementById('paAuthorArchive');
      authorArchiveBtn.addEventListener('click', async function() {
        const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) { if (window.fw.openAuth) window.fw.openAuth('login'); return; }
        const isAuthor = record.authorId != null && record.authorId === cu.id;
        const isOwner = cu.is_owner === true;
        if (!isAuthor && !isOwner) {
          await window.fw.ui.alert('只有页面作者本人或站长可以操作。', { type: 'warn' });
          return;
        }

        if (!await window.fw.ui.confirm(
          '页面：' + pagePath + '\n\n确定继续？',
          { title: '移至旧页面', type: 'warn' }
        )) return;

        authorArchiveBtn.disabled = true;
        const oldText = authorArchiveBtn.textContent;
        authorArchiveBtn.textContent = '处理中…';

        try {
          const r = await fetch('/api/move-page', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath, target: 'old' })
          });
          const data = await r.json();

          if (r.ok && data.success) {
            if (data.namesSynced === false) {
              await window.fw.ui.alert(
                '页面已移动，但名称索引同步失败：' + (data.namesSyncError || '未知错误') +
                '\n\n请到 GitHub 手动检查 list-names.json。\n\n（本次不会自动跳转，处理完请手动返回）',
                { type: 'warn' }
              );
            } else {
              await window.fw.ui.alert(
                '已移至旧页面：' + data.to + '\n\n2 秒后返回主页。',
                { type: 'success' }
              );
              setTimeout(function() { location.href = '/'; }, 2000);
              return;
            }
          } else {
            await window.fw.ui.alert('失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
          }
        } catch (e) {
          await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }

        authorArchiveBtn.disabled = false;
        authorArchiveBtn.textContent = oldText;
      });

      // 管理员面板
      const adminOptionsBtn = document.getElementById('paAdminOptions');
      const adminPanel = document.getElementById('paAdminPanel');

      function refreshAdminPanel() {
        const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) return;

        const isOwner = cu.is_owner === true;
        const isAdmin = cu.is_admin === true;
        const isAuthor = record.authorId != null && record.authorId === cu.id;

        document.getElementById('paMoveToTrimmed').hidden = !(isOwner || isAdmin);
        document.getElementById('paMoveToOld').hidden = !(isOwner || isAdmin);
        document.getElementById('paDeleteForever').hidden = !isOwner;

        const allowMoveBtn = document.getElementById('paAllowMove');
        if (isOwner && isAuthor && !record.allowMoveByAdmin) {
          allowMoveBtn.hidden = false;
        } else {
          allowMoveBtn.hidden = true;
        }
      }

      adminOptionsBtn.addEventListener('click', async function() {
        const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) { if (window.fw.openAuth) window.fw.openAuth('login'); return; }

        const isOwner = cu.is_owner === true;
        const isAdmin = cu.is_admin === true;
        if (!isOwner && !isAdmin) {
          await window.fw.ui.alert('只有管理员或站长可以使用管理员选项。', { type: 'warn' });
          return;
        }

        adminPanel.hidden = !adminPanel.hidden;
        if (!adminPanel.hidden) refreshAdminPanel();
      });

      async function doMove(target) {
        const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) return;

        const label = target === 'trimmed' ? '保留页面' : '旧页面';
        const isOwner = cu.is_owner === true;
        const note = isOwner
          ? '站长操作将直接执行，无需投票。'
          : '管理员操作需要 2 位管理员同意才能执行。';

        if (!await window.fw.ui.confirm(
          '页面：' + pagePath + '\n\n' + note + '\n\n确定继续？',
          { title: '移至' + label, type: 'warn' }
        )) return;

        try {
          const r = await fetch('/api/move-page', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath, target: target })
          });
          const data = await r.json();

          if (r.ok && data.success) {
            if (data.namesSynced === false) {
              await window.fw.ui.alert(
                '页面已移动，但名称索引同步失败：' + (data.namesSyncError || '未知错误') +
                '\n\n请到 GitHub 手动检查 list-names.json。\n\n（本次不会自动跳转，处理完请手动返回）',
                { type: 'warn' }
              );
            } else {
              await window.fw.ui.alert(
                '已移至' + label + '：' + data.to + '\n\n2 秒后返回主页。',
                { type: 'success' }
              );
              setTimeout(function() { location.href = '/'; }, 2000);
            }
          } else if (r.ok && data.voted) {
            await window.fw.ui.alert(
              data.message + '\n\n当前同意：' + data.currentVotes.join('、'),
              { type: 'info' }
            );
          } else {
            await window.fw.ui.alert('失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
          }
        } catch (e) {
          await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }
      }

      document.getElementById('paMoveToTrimmed').addEventListener('click', function() { doMove('trimmed'); });
      document.getElementById('paMoveToOld').addEventListener('click', function() { doMove('old'); });

      document.getElementById('paDeleteForever').addEventListener('click', async function() {
        if (!await window.fw.ui.confirm(
          '页面：' + pagePath + '\n\n此操作不可撤销，HTML 文件和 pages.json 记录都会被永久删除。\n\n确定继续？',
          { title: '删除页面', type: 'danger' }
        )) return;

        if (!await window.fw.ui.confirm(
          '真的要删除这个页面吗？',
          { title: '最终确认', type: 'danger' }
        )) return;

        const btn = this;
        btn.disabled = true;
        btn.textContent = '删除中…';

        try {
          const r = await fetch('/api/delete-page', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath })
          });
          const data = await r.json();

          if (r.ok && data.success) {
            await window.fw.ui.alert('页面已删除。\n\n2 秒后返回主页。', { type: 'success' });
            setTimeout(function() { location.href = '/'; }, 2000);
            return;
          }

          await window.fw.ui.alert('删除失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
        } catch (e) {
          await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }

        btn.disabled = false;
        btn.textContent = '删除页面';
      });

      document.getElementById('paAllowMove').addEventListener('click', async function() {
        if (!await window.fw.ui.confirm(
          '授权后管理员凑够 2 票即可移动。',
          { title: '允许管理员移动', type: 'warn' }
        )) return;

        const btn = this;
        btn.disabled = true;
        btn.textContent = '授权中…';

        try {
          const r = await fetch('/api/owner-allow-move', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath })
          });
          const data = await r.json();

          if (r.ok) {
            await window.fw.ui.alert('已授权。管理员现在可以移动此页面。', { type: 'success' });
            record.allowMoveByAdmin = true;
            refreshAdminPanel();
            return;
          }

          await window.fw.ui.alert('失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
        } catch (e) {
          await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }

        btn.disabled = false;
        btn.textContent = '允许移动';
      });
    })
    .catch(function(e) {
      console.error('[initPageActions] 失败:', e);
    });
})();