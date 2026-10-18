// 页面底部工具卡片：编辑 / 讨论 / 评分 / 反向链接 / 作者 / 展示源代码
// 依赖：core.js / account.js（提供 fw.esc 等）
// 本文件自包含三个子模块：author / source / rating
// （原 js/page-actions/* 已合并到此，无需单独引入）
//
// 流程：location.pathname → /xxx → 查 /api/pages?path=
//       D1 里找不到记录时静默退出（用于用户页 / 讨论页 / 搜索页等）

(function M9_pageActions() {
  'use strict';

  // 【核心修复】如果是被嵌套在 iframe 里（比如实时预览框），直接退出！
  // 防止预览页面里再次生成“编辑源代码”按钮，造成无限套娃和事件失效。
  if (window.self !== window.top) {
    return;
  }

  const esc = window.fw.esc;
  const escapeAttr = window.fw.escapeAttr;

  let pagePath = location.pathname;
  if (pagePath === '/' || pagePath === '') {
    pagePath = '/index.html';
  } else if (!/\.html?$/i.test(pagePath)) {
    pagePath = pagePath + '.html';
  }

  // 沙盒域名下：URL 简洁（/tutorial.html），实际文件在 /sandbox/tutorial.html
  // 把 API 请求的路径映射回 D1 里的真实路径
  // 例外：草稿（/drafts/*）已完整，已带 /sandbox/ 的不再映射
  const isSandboxHost = location.hostname.indexOf('sandbox.') === 0;
  const isDraftPath = /^\/drafts\//.test(pagePath);
  const isSandboxPrefixed = /^\/sandbox\//.test(pagePath);
  if (isSandboxHost && !isDraftPath && !isSandboxPrefixed) {
    pagePath = '/sandbox' + pagePath;
  }

  // 补上缺失的变量定义
  const isDraft = isDraftPath;
  const fetchUrl = isDraft
    ? '/api/draft-meta?path=' + encodeURIComponent(pagePath.replace(/^\//, ''))
    : '/api/pages?path=' + encodeURIComponent(pagePath);

  // ===== 迭代导航 =====
  // 命名约定：xxx-1.html / xxx-2.html / xxx-3.html
  // 检测到当前页是迭代页 → 找到同组的所有页 → 顶部/底部注入导航
  function detectIteration() {
    // 匹配 xxx-part1.html / xxx-part2.html
    const m = pagePath.match(/^(.*?)-part(\d+)\.html?$/i);
    if (!m) return null;

    const base = m[1];          // "xxx"
    const num = parseInt(m[2], 10); // 1
    if (!isFinite(num) || num < 1) return null;

    return { base: base, num: num };
  }

  // 简单加个内存缓存，防止同一个页面刷新反复查
  const siblingCache = {};
  function findSiblings(base) {
    if (siblingCache[base]) return Promise.resolve(siblingCache[base]);

    const isDraftGroup = base.indexOf('/drafts/') === 0;
    const url = isDraftGroup ? '/api/drafts' : '/api/pages';

    return fetch(url, { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        let list = [];
        if (Array.isArray(data)) list = data;
        else if (data && Array.isArray(data.pages)) list = data.pages;
        else if (data && Array.isArray(data.drafts)) list = data.drafts;

        const safeBase = base.replace(/^\//, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp('^' + safeBase + '-part(\\d+)\\.html?$', 'i');

        const result = list.map(function (item) {
          const p = String(item.path || '').replace(/^\//, '');
          const match = p.match(re);
          if (!match) return null;
          return { num: parseInt(match[1], 10), path: item.path, title: item.title || item.path };
        }).filter(Boolean).sort(function (a, b) { return a.num - b.num; });
        
        siblingCache[base] = result;
        return result;
      })
      .catch(function () { return null; });
  }

  function renderIterationNav(siblings, currentNum) {
    if (!siblings || siblings.length < 2) return;

    const items = siblings.map(function (s) {
      const isCurrent = s.num === currentNum;
      const href = s.path;
      if (isCurrent) {
        return '<span class="iteration-nav-item active">迭代 ' + s.num + '</span>';
      }
      return '<a href="' + escapeAttr(href) + '" class="iteration-nav-item">迭代 ' + s.num + '</a>';
    }).join('');

    const nav = '<nav class="iteration-nav" aria-label="迭代导航">' + items + '</nav>';

    // 插到 page-container 顶部
    const container = document.querySelector('.page-container');
    if (container) {
      const region = container.querySelector('.region-content');
      if (region) {
        region.insertAdjacentHTML('afterbegin', nav);
      } else {
        container.insertAdjacentHTML('afterbegin', nav);
      }

      // 底部也放一份（镜像）
      const footerNav = '<nav class="iteration-nav iteration-nav-bottom" aria-label="迭代导航">' + items + '</nav>';
      if (region) {
        region.insertAdjacentHTML('beforeend', footerNav);
      } else {
        container.insertAdjacentHTML('beforeend', footerNav);
      }
    }
  }

  // 只在非草稿页跑迭代导航（草稿在沙盒里也生效）
  const iterInfo = detectIteration();
  if (iterInfo) {
    findSiblings(iterInfo.base).then(function (siblings) {
      renderIterationNav(siblings, iterInfo.num);
    });
  }

  fetch(fetchUrl)
    .then(function(r) { return r.json(); })
    .then(function(resp) {
      const record = isDraft ? (resp && resp.record) : (resp && resp.page);
      if (!record) return;

      const container = document.querySelector('.page-container');
      if (!container) return;

      const MAIN_HOST_PA = 'https://facesworld.gn0.cc';
      const forumUrl = (isSandboxHost && pagePath.indexOf('/drafts/') !== 0
                          ? MAIN_HOST_PA
                          : '')
                       + '/forum?path=' + encodeURIComponent(pagePath);
      const draftHide = isDraft ? ' hidden' : '';

      const cardsHtml = `
        <div class="page-action-cards${isDraft ? ' draft-mode' : ''}">
          ${isDraft ? '' : '<button type="button" class="page-action-card" id="paRate">评分</button>'}
          <button type="button" class="page-action-card" id="paEdit"${draftHide}>编辑</button>
          <button type="button" class="page-action-card" id="paTags">标签</button>
          <button type="button" class="page-action-card" id="paRename">重命名</button>
          <button type="button" class="page-action-card" id="paAuthor">作者</button>
          ${/^\/drafts\/.+?-edit-[a-z0-9]+\.html?$/i.test(pagePath) ? '' : `<a href="${esc(forumUrl)}" class="page-action-card">讨论</a>`}
          <button type="button" class="page-action-card" id="paBacklinks"${draftHide}>反向链接</button>
          <button type="button" class="page-action-card" id="paHistory"${draftHide}>历史版本</button>
          <button type="button" class="page-action-card" id="paSource"${draftHide}>展示源代码</button>
          ${isDraft ? '<button type="button" class="page-action-card" id="paSourceEdit">编辑源代码</button>' : ''}
        </div>`;

      const html = cardsHtml + `
        <div class="page-rate-panel" id="paRatePanel" hidden>
          <div class="rate-row">
            <div class="rate-score" id="paRateScore">…</div>
            <button type="button" class="rate-btn" id="paRateUp" title="+1">+</button>
            <button type="button" class="rate-btn" id="paRateDown" title="-1">−</button>
            <button type="button" class="rate-btn" id="paRateNone" title="0">✕</button>
          </div>
          <div class="rate-raters-toggle" id="paRateRatersToggle">+ 为此页评分的人（0）</div>
          <div class="rate-raters" id="paRateRaters" hidden></div>
        </div>
        <div class="page-backlinks-panel" id="paBacklinksPanel" hidden></div>
        <div class="page-history-panel" id="paHistoryPanel" hidden></div>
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
        <div class="page-tags-panel" id="paTagsPanel" hidden></div>
        <div class="page-rename-panel" id="paRenamePanel" hidden></div>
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
         'paRatePanel', 'paBacklinksPanel', 'paHistoryPanel',
         'paTagsPanel', 'paRenamePanel'].forEach(function(id) {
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
        const modules = ['author', 'source', 'rating', 'tags', 'rename', 'history'];
        modules.forEach(m => {
          if (window.fw.pageActions[m] && window.fw.pageActions[m].register) {
            try {
              window.fw.pageActions[m].register(ctx);
            } catch (e) {
              console.error(`[page-actions] 模块 ${m} 初始化失败，但这不会影响其他功能:`, e);
            }
          }
        });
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
              location.href = '/sandbox';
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

// ============================================================
// 子模块：修订历史
// ============================================================

(function() {
  'use strict';
  window.fw = window.fw || {};
  window.fw.pageActions = window.fw.pageActions || {};

  function register(ctx) {
    const fw = window.fw;
    const record = ctx.record;
    const pagePath = ctx.pagePath;
    const esc = ctx.esc;
    const closeAllBlocks = ctx.closeAllBlocks;

    const btn = document.getElementById('paHistory');
    const panel = document.getElementById('paHistoryPanel');
    if (!btn || !panel) return;

    let loaded = false;

    function formatTime(iso) {
      if (!iso) return '';
      const d = new Date(iso);
      const pad = function(n) { return String(n).padStart(2, '0'); };
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
             ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    }

    function renderList(revisions) {
      if (!revisions.length) {
        panel.innerHTML =
          '<div class="backlinks-title">修订历史</div>' +
          '<div class="backlinks-empty">还没有历史记录</div>';
        return;
      }

      // 权限判断：只有作者和站长能回滚
      const cu = fw.getCurrentUser && fw.getCurrentUser();
      const isAuthor = cu && record.authorId != null && record.authorId === cu.id;
      const isOwner = cu && cu.is_owner === true;
      const canRevert = isAuthor || isOwner;

      // 当前版本 = 第一条（最新的）
      const currentSha = revisions[0].sha;

      panel.innerHTML =
        '<div class="backlinks-title">修订历史（' + revisions.length + '）</div>' +
        '<ul class="history-list">' +
          revisions.map(function(r, i) {
            const isCurrent = r.sha === currentSha;
            const authorHtml = r.user ? esc(r.user) : '<span class="deleted-user">系统</span>';
            return '<li class="history-item' + (isCurrent ? ' is-current' : '') + '">' +
              '<div class="history-head">' +
                '<span class="history-time">' + esc(formatTime(r.committedAt)) + '</span>' +
                '<span class="history-user">' + authorHtml + '</span>' +
                (isCurrent ? '<span class="history-badge">当前版本</span>' : '') +
              '</div>' +
              '<div class="history-action">' + esc(r.action || '') + '</div>' +
              '<div class="history-ops">' +
                '<button type="button" class="history-view-btn" data-sha="' + esc(r.sha) + '">查看</button>' +
                (canRevert && !isCurrent
                  ? '<button type="button" class="history-revert-btn" data-sha="' + esc(r.sha) + '" data-index="' + i + '">回滚到此版本</button>'
                  : '') +
              '</div>' +
            '</li>';
          }).join('') +
        '</ul>';

      // 查看版本内容
      panel.querySelectorAll('.history-view-btn').forEach(function(b) {
        b.addEventListener('click', function() {
          openViewModal(b.getAttribute('data-sha'), revisions);
        });
      });

      // 回滚
      panel.querySelectorAll('.history-revert-btn').forEach(function(b) {
        b.addEventListener('click', async function() {
          const sha = b.getAttribute('data-sha');
          const idx = Number(b.getAttribute('data-index'));
          const rev = revisions[idx] || {};
          const ok = await fw.ui.confirm(
            '将页面回滚到 ' + formatTime(rev.committedAt) + ' 的版本？\n\n' +
            '这会创建一个新的"回滚"提交，当前版本不会丢失。',
            { title: '回滚', type: 'warn' }
          );
          if (!ok) return;

          b.disabled = true;
          b.textContent = '回滚中…';

          try {
            const resp = await fetch('/api/page-revert', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: pagePath, sha: sha })
            });
            const data = await resp.json();
            if (resp.ok && data.success) {
              await fw.ui.alert(
                '已回滚到 ' + data.revertedTo + '。\n\n页面将刷新。',
                { type: 'success' }
              );
              location.reload();
              return;
            }
            await fw.ui.alert('回滚失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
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

    function openViewModal(sha, _revisions) {
      const old = document.getElementById('paHistoryViewModal');
      if (old) old.parentNode.removeChild(old);

      const overlay = document.createElement('div');
      overlay.className = 'ui-modal';
      overlay.id = 'paHistoryViewModal';
      overlay.innerHTML =
        '<div class="ui-modal-box" style="max-width:900px;">' +
          '<div class="ui-modal-title">版本 ' + esc(sha.slice(0, 7)) + '</div>' +
          '<div class="history-view-content" id="paHistoryViewContent">正在加载…</div>' +
          '<div class="ui-modal-actions">' +
            '<button type="button" class="ui-modal-btn" id="paHistoryViewClose">关闭</button>' +
          '</div>' +
        '</div>';

      document.body.appendChild(overlay);
      requestAnimationFrame(function() { overlay.classList.add('show'); });

      function close() {
        overlay.classList.remove('show');
        setTimeout(function() {
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        }, 200);
      }

      document.getElementById('paHistoryViewClose').addEventListener('click', close);
      overlay.addEventListener('click', function(e) {
        if (e.target === overlay) close();
      });

      // 拉内容
      (async function() {
        const box = document.getElementById('paHistoryViewContent');
        try {
          const resp = await fetch(
            '/api/page-revision-content?path=' +
            encodeURIComponent(pagePath) + '&sha=' + encodeURIComponent(sha),
            { credentials: 'same-origin' }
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

    btn.addEventListener('click', function() {
      const willOpen = panel.hidden;
      closeAllBlocks('paHistoryPanel');
      if (!willOpen) { panel.hidden = true; return; }
      panel.hidden = false;
      if (loaded) return;

      panel.innerHTML =
        '<div class="backlinks-title">修订历史</div>' +
        '<div class="backlinks-loading">正在加载…</div>';

      (async function() {
        try {
          const resp = await fetch(
            '/api/page-history?path=' + encodeURIComponent(pagePath),
            { credentials: 'same-origin' }
          );
          const data = await resp.json();
          if (!resp.ok) {
            panel.innerHTML =
              '<div class="backlinks-title">修订历史</div>' +
              '<div class="backlinks-error">加载失败：' + esc((data && data.error) || '未知错误') + '</div>';
            return;
          }
          renderList(data.revisions || []);
          loaded = true;
        } catch (e) {
          panel.innerHTML =
            '<div class="backlinks-title">修订历史</div>' +
            '<div class="backlinks-error">网络错误：' + esc(e.message) + '</div>';
        }
      })();
    });
  }

  window.fw.pageActions.history = { register: register };
})();

// ============================================================
// 子模块：作者块 + 共同创作者
// ============================================================

(function() {
  'use strict';
  window.fw = window.fw || {};
  window.fw.pageActions = window.fw.pageActions || {};

  function register(ctx) {
    const fw = window.fw;
    const record = ctx.record;
    const pagePath = ctx.pagePath;
    const esc = ctx.esc;
    const escapeAttr = ctx.escapeAttr;
    const closeAllBlocks = ctx.closeAllBlocks;

    const authorBtn = document.getElementById('paAuthor');
    const authorBlock = document.getElementById('paAuthorBlock');

    // URL 白名单：只允许 http(s):// 或（可选）站内相对路径
    function safeUrl(url, allowRelative) {
      const s = String(url == null ? '' : url).trim();
      if (!s) return '';
      if (/^https?:\/\//i.test(s)) return s;
      if (allowRelative && /^\/[a-zA-Z0-9_\-\.\/]+$/.test(s)) return s;
      return '';
    }

    function renderAuthorBlock() {
      try {
        const authors = [];
        if (record.author) {
          authors.push({
            name: record.author,
            primary: true,
            label: '原作者',
            id: record.authorId
          });
        }
        if (Array.isArray(record.coAuthors)) {
          record.coAuthors.forEach(function(ca) {
            if (!ca) return;
            let n, l, id;
            let isExt = false;
            let extAvatar = '';
            const extLinks = [];
            if (typeof ca === 'string') {
              n = ca; l = '共同创作者'; id = null;
            } else if (ca && ca.name) {
              n = ca.name;
              l = ca.label || '共同创作者';
              id = (ca.id != null) ? ca.id : null;
              isExt = ca.external === true;
              if (isExt) {
                extAvatar = safeUrl(ca.avatar, true);
                if (Array.isArray(ca.links)) {
                  ca.links.forEach(function(lk) {
                    if (!lk || !lk.url) return;
                    const u = safeUrl(lk.url, false);
                    if (!u) return;
                    extLinks.push({
                      platform: String(lk.platform || '').trim() || '主页',
                      url: u
                    });
                  });
                }
              }
            } else {
              return;
            }
            if (n && n !== record.author) {
              authors.push({
                name: n,
                primary: false,
                label: l,
                id: id,
                external: isExt,
                extAvatar: extAvatar,
                extLinks: extLinks
              });
            }
          });
        }

        if (!authors.length) {
          authorBlock.innerHTML =
            '<div class="page-author-header"><span>本页作者</span></div>' +
            '<div class="page-author-empty">暂无作者信息</div>';
          return;
        }

        const cu = fw.getCurrentUser && fw.getCurrentUser();
        const isAuthor = cu && record.authorId != null && record.authorId === cu.id;

        const rolesLoadFailed = fw.rolesLoadFailed === true;

        const entries = authors.map(function(a) {
          let isDeleted = false;
          if (!a.external && !rolesLoadFailed && fw.rolesLoaded) {
            let isAlive;
            if (a.primary) {
              isAlive = fw.authorIsAlive({
                authorId: record.authorId,
                author: a.name
              });
            } else if (a.id != null) {
              const rr = fw.roles || { activeUserIds: [] };
              isAlive = rr.activeUserIds.indexOf(a.id) !== -1;
            } else {
              const rr2 = fw.roles || { activeUsernames: [] };
              isAlive = rr2.activeUsernames.indexOf(a.name) !== -1;
            }
            isDeleted = !isAlive;
          }
          return Object.assign({}, a, { isDeleted: isDeleted });
        });

        const primaryIsDeleted = entries.some(function(e) {
          return e.primary && e.isDeleted;
        });
        const hasCoAuthors = entries.some(function(e) { return !e.primary; });
        const canManage = isAuthor && !primaryIsDeleted;

        const removeMode = authorBlock.classList.contains('author-remove-mode');

        let headerRight = '';
        if (canManage && hasCoAuthors) {
          headerRight = `<button type="button" class="page-author-remove-toggle${removeMode ? ' active' : ''}" id="paRemoveToggle">${removeMode ? '完成' : '删除共同创作者'}</button>`;
        }

        let html = `
          <div class="page-author-header">
            <span>本页作者</span>
            ${headerRight}
          </div>
          <div class="page-author-list${removeMode ? ' remove-mode' : ''}">`;

        entries.forEach(function(a) {
          const liveName = (typeof fw.liveUsername === 'function')
            ? fw.liveUsername(a.id, a.name)
            : a.name;

          const nameHtml = a.isDeleted ? 'de-registered' : esc(liveName);

          let avatarHtml;
          if (a.external && a.extAvatar) {
            avatarHtml = `<img class="page-author-avatar" src="${esc(a.extAvatar)}" alt="">`;
          } else if (typeof fw.renderAvatar === 'function') {
            avatarHtml = fw.renderAvatar(liveName, 'page-author-avatar', a.isDeleted, a.id);
          } else {
            avatarHtml = `<div class="page-author-avatar">${esc((liveName || '?').charAt(0).toUpperCase())}</div>`;
          }

          const innerContent = `${avatarHtml}<span class="page-author-name${a.isDeleted ? ' deleted-user' : ''}">${nameHtml}</span><span class="page-author-badge ${a.primary ? 'primary' : 'co'}">${esc(a.primary ? '原作者' : (a.label || '共同创作者'))}</span>`;

          if (a.isDeleted) {
            html += `<span class="page-author-item is-deleted" title="作者已注销"><span class="page-author-inner">${innerContent}</span></span>`;
          } else if (a.external) {
            const extLinkCount = Array.isArray(a.extLinks) ? a.extLinks.length : 0;

            html += `<span class="page-author-item is-external${extLinkCount > 0 ? ' is-clickable' : ''}"${extLinkCount === 0 ? ' title="未注册贡献者"' : ''}>`;

            if (extLinkCount === 1) {
              html += `<a class="page-author-inner" href="${escapeAttr(a.extLinks[0].url)}" target="_blank" rel="noopener noreferrer" title="前往 ${escapeAttr(a.extLinks[0].platform)}">${innerContent}</a>`;
            } else if (extLinkCount > 1) {
              html += `<button type="button" class="page-author-inner page-author-inner-btn" data-ext-name="${esc(a.name)}" title="查看 TA 的主页">${innerContent}</button>`;
            } else {
              html += `<span class="page-author-inner">${innerContent}</span>`;
            }

            // 外部协作者不支持通过前端移除 —— 只能由站长在 GitHub 上
            // 手动编辑 pages.json。故意不渲染移除按钮，避免误导。
            html += '</span>';
          } else {
            html += `<span class="page-author-item"><a class="page-author-inner" href="/users/${encodeURIComponent(liveName)}">${innerContent}</a>`;
            if (!a.primary) {
              html += `<button type="button" class="page-author-remove" data-name="${esc(a.name)}"${a.id != null ? ' data-id="' + a.id + '"' : ''} title="移除共同创作者">−</button>`;
            }
            html += '</span>';
          }
        });

        if (canManage) {
          html += `<button type="button" class="page-author-add" id="paAddCoauthor"${removeMode ? ' hidden' : ''} title="添加共同创作者">+</button>`;
        }

        html += '</div>';
        authorBlock.innerHTML = html;

        const addBtn = document.getElementById('paAddCoauthor');
        if (addBtn) {
          addBtn.addEventListener('click', function(e) {
            e.preventDefault();
            openCoauthorModal();
          });
        }

        const removeToggle = document.getElementById('paRemoveToggle');
        const listEl = authorBlock.querySelector('.page-author-list');
        if (removeToggle && listEl) {
          removeToggle.addEventListener('click', function() {
            const nowRemove = !authorBlock.classList.contains('author-remove-mode');
            authorBlock.classList.toggle('author-remove-mode', nowRemove);
            listEl.classList.toggle('remove-mode', nowRemove);
            removeToggle.textContent = nowRemove ? '完成' : '删除共同创作者';
            removeToggle.classList.toggle('active', nowRemove);
            if (addBtn) addBtn.hidden = nowRemove;
          });
        }

        const removeBtns = authorBlock.querySelectorAll('.page-author-remove');
        for (let ri = 0; ri < removeBtns.length; ri++) {
          removeBtns[ri].addEventListener('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            const name = this.getAttribute('data-name');
            const idStr = this.getAttribute('data-id');
            const isExt = this.getAttribute('data-external') === '1';
            let uid = idStr ? parseInt(idStr, 10) : null;
            if (uid != null && !Number.isFinite(uid)) uid = null;
            removeCoauthor(name, uid, this, isExt);
          });
        }

        const extBtns = authorBlock.querySelectorAll('.page-author-inner-btn');
        for (let ei = 0; ei < extBtns.length; ei++) {
          extBtns[ei].addEventListener('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            const extName = this.getAttribute('data-ext-name');
            let target = null;
            for (let k = 0; k < entries.length; k++) {
              if (entries[k].external && entries[k].name === extName) {
                target = entries[k];
                break;
              }
            }
            if (target) openExternalModal(target);
          });
        }

        function removeCoauthor(name, uid, btn, isExternal) {
          if (!name) return;
          btn.disabled = true;
          const oldText = btn.textContent;
          btn.textContent = '…';

          if (isExternal) {
            record.coAuthors = (record.coAuthors || []).filter(function(ca) {
              const n = typeof ca === 'string' ? ca : (ca && ca.name);
              return n !== name;
            });
            renderAuthorBlock();
            return;
          }

          fetch('/api/coauthor', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'remove', path: pagePath, name: name, userId: uid })
          })
          .then(function(r) {
            return r.json().then(function(d) { return { ok: r.ok, data: d }; });
          })
          .then(function(res) {
            if (res.ok && res.data.success) {
              record.coAuthors = (record.coAuthors || []).filter(function(ca) {
                const n = typeof ca === 'string' ? ca : (ca && ca.name);
                return n !== name;
              });
              renderAuthorBlock();
            } else {
              fw.ui.alert('移除失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
              btn.disabled = false;
              btn.textContent = oldText;
            }
          })
          .catch(function(e) {
            fw.ui.alert('网络错误：' + e.message, { type: 'error' });
            btn.disabled = false;
            btn.textContent = oldText;
          });
        }
      } catch (e) {
        console.error('[renderAuthorBlock] 渲染失败:', e);
        authorBlock.innerHTML =
          '<div class="page-author-header"><span>本页作者</span></div>' +
          '<div class="page-author-empty">渲染失败：' + esc(e.message || String(e)) + '</div>';
      }
    }

    function openExternalModal(entry) {
      const old = document.getElementById('paExternalModal');
      if (old) old.parentNode.removeChild(old);

      let avatarHtml;
      if (entry.extAvatar) {
        avatarHtml = `<img class="ext-avatar" src="${esc(entry.extAvatar)}" alt="">`;
      } else {
        const initial = (entry.name || '?').charAt(0).toUpperCase();
        avatarHtml = `<div class="ext-avatar ext-avatar-placeholder">${esc(initial)}</div>`;
      }

      const linksHtml = entry.extLinks.map(function(lk) {
        return `<a class="ext-link" href="${escapeAttr(lk.url)}" target="_blank" rel="noopener noreferrer">${esc(lk.platform)}<span class="ext-link-arrow">↗</span></a>`;
      }).join('');

      const overlay = document.createElement('div');
      overlay.className = 'ext-modal';
      overlay.id = 'paExternalModal';
      overlay.innerHTML = `
        <div class="ext-box">
          ${avatarHtml}
          <div class="ext-name">${esc(entry.name)}</div>
          <div class="ext-label">${esc(entry.label || '贡献者')}</div>
          <div class="ext-links">${linksHtml}</div>
          <button type="button" class="ext-close" id="paExtClose">关闭</button>
        </div>`;

      document.body.appendChild(overlay);
      requestAnimationFrame(function() { overlay.classList.add('show'); });

      function close() {
        overlay.classList.remove('show');
        setTimeout(function() {
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        }, 200);
      }

      document.getElementById('paExtClose').addEventListener('click', close);
      overlay.addEventListener('click', function(e) {
        if (e.target === overlay) close();
      });
      const onEsc = function(e) {
        if (e.key === 'Escape') {
          document.removeEventListener('keydown', onEsc);
          close();
        }
      };
      document.addEventListener('keydown', onEsc);
    }

    authorBtn.addEventListener('click', function() {
      const willOpen = authorBlock.hidden;
      closeAllBlocks('paAuthorBlock');
      if (!willOpen) {
        authorBlock.hidden = true;
        return;
      }
      authorBlock.hidden = false;

      renderAuthorBlock();

      if (fw.rolesReady && !fw.rolesLoaded) {
        fw.rolesReady.then(function() {
          if (!authorBlock.hidden) renderAuthorBlock();
        }).catch(function(e) { console.error('[fw] 页面数据加载失败:', e); });
      }
    });

    const coauthorModal  = document.getElementById('paCoauthorModal');
    const coauthorInput  = document.getElementById('paCoauthorInput');
    const coauthorLabel  = document.getElementById('paCoauthorLabel');
    const coauthorError  = document.getElementById('paCoauthorError');
    const coauthorCancel = document.getElementById('paCoauthorCancel');
    const coauthorSubmit = document.getElementById('paCoauthorSubmit');

    function openCoauthorModal() {
      coauthorInput.value = '';
      coauthorLabel.value = '';
      coauthorError.textContent = '';
      coauthorModal.hidden = false;
      coauthorInput.focus();
    }
    function closeCoauthorModal() { coauthorModal.hidden = true; }

    coauthorCancel.addEventListener('click', closeCoauthorModal);
    coauthorModal.addEventListener('click', function(e) {
      if (e.target === coauthorModal) closeCoauthorModal();
    });

    coauthorSubmit.addEventListener('click', function() {
      const input = coauthorInput.value.trim();
      const label = coauthorLabel.value.trim();

      if (!input) { coauthorError.textContent = '请输入用户名或用户 ID'; return; }
      const labelLen = Array.from(label).length;
      if (label && (labelLen < 2 || labelLen > 5)) {
        coauthorError.textContent = '标签长度为 2-5 个字';
        return;
      }

      let payload;
      if (/^\d+$/.test(input)) {
        payload = { action: 'add', path: pagePath, userId: parseInt(input, 10), label: label };
      } else {
        payload = { action: 'add', path: pagePath, username: input, label: label };
      }

      coauthorSubmit.disabled = true;
      coauthorSubmit.textContent = '添加中…';
      coauthorError.textContent = '';

      fetch('/api/coauthor', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })
      .then(function(r) {
        return r.json().then(function(d) { return { ok: r.ok, data: d }; });
      })
      .then(function(res) {
        if (res.ok && res.data.success) {
          if (!Array.isArray(record.coAuthors)) record.coAuthors = [];
          const newName = res.data.username;
          const newLabel = res.data.label || '共同创作者';
          const exists = record.coAuthors.some(function(ca) {
            const n = typeof ca === 'string' ? ca : (ca && ca.name);
            return n === newName;
          });
          if (!exists) {
            record.coAuthors.push({ name: newName, label: newLabel });
          }
          closeCoauthorModal();
          renderAuthorBlock();
        } else {
          coauthorError.textContent = (res.data && res.data.error) || '添加失败';
        }
      })
      .catch(function(e) {
        coauthorError.textContent = '网络错误：' + e.message;
      })
      .finally(function() {
        coauthorSubmit.disabled = false;
        coauthorSubmit.textContent = '添加';
      });
    });
  }

  window.fw.pageActions.author = { register: register };
})();


// ============================================================
// 子模块：源代码展示 + 编辑源代码面板
// ============================================================

(function() {
  'use strict';
  window.fw = window.fw || {};
  window.fw.pageActions = window.fw.pageActions || {};

  function register(ctx) {
    const fw = window.fw;
    const container = ctx.container;
    const pagePath = ctx.pagePath;
    const esc = ctx.esc;
    const closeAllBlocks = ctx.closeAllBlocks;

    const sourceBtn   = document.getElementById('paSource');
    const sourceBlock = document.getElementById('paSourceBlock');
    const sourcePre   = document.getElementById('paSourcePre');
    const sourceClose = document.getElementById('paSourceClose');
    let sourceLoaded = false;

    sourceBtn.addEventListener('click', function() {
      const willOpen = sourceBlock.hidden;
      closeAllBlocks('paSourceBlock');
      if (!willOpen) {
        sourceBlock.hidden = true;
        return;
      }
      sourceBlock.hidden = false;
      if (sourceLoaded) return;

      sourcePre.textContent = '正在加载…';
      (async function() {
        try {
          const r = await fetch('/api/page-source?path=' + encodeURIComponent(pagePath));
          if (!r.ok) throw new Error('HTTP ' + r.status);
          const text = await r.text();
          sourcePre.textContent = text;
          sourceLoaded = true;
        } catch (e) {
          sourcePre.textContent = '加载失败：' + e.message;
        }
      })();
    });

    const sourceCopy = document.getElementById('paSourceCopy');
    if (sourceCopy) {
      sourceCopy.addEventListener('click', function() {
        const text = sourcePre.textContent || '';
        if (!text || text === '正在加载…') {
          fw.ui.alert('暂无内容可复制', { type: 'warn' });
          return;
        }

        const done = function() {
          sourceCopy.textContent = '已复制';
          setTimeout(function() { sourceCopy.textContent = '复制'; }, 1500);
        };
        const fail = function() {
          fw.ui.alert('复制失败，请手动选中复制', { type: 'error' });
        };

        fw.util.copyText(text).then(done).catch(fail);
      });
    }

    sourceClose.addEventListener('click', function() {
      sourceBlock.hidden = true;
    });

    (function initSourceEditor() {
      const btn = document.getElementById('paSourceEdit');
      if (!btn) return;

      // ===== 懒加载 CodeMirror =====
      let cmLoading = null;
      function loadCodeMirror() {
        if (window.CodeMirror) return Promise.resolve();
        if (cmLoading) return cmLoading;

        cmLoading = new Promise(function(resolve) {
          // 1. 加载 CSS（根据你的目录结构调整为 css/codemirror/ 且不带 .min）
          if (!document.querySelector('link[data-cm]')) {
            const cssFiles = [
              '/css/codemirror/codemirror.min.css',
              '/css/codemirror/show-hint.min.css',
              '/css/codemirror/dialog.css',
              '/css/codemirror/fullscreen.css',
              '/css/codemirror/foldgutter.min.css'
            ];
            cssFiles.forEach(function(href) {
              const link = document.createElement('link');
              link.rel = 'stylesheet';
              link.href = href;
              link.setAttribute('data-cm', '1');
              document.head.appendChild(link);
            });
          }

          // 2. 加载 JS（按截图你的文件名很多没有 .min）
          function loadScript(src) {
            return new Promise(function(res) {
              const s = document.createElement('script');
              s.src = src;
              s.onload = res; 
              s.onerror = function() { 
                console.warn('插件加载失败，忽略: ' + src); 
                res(); // 容错，防止卡死
              };
              document.head.appendChild(s);
            });
          }

          loadScript('/js/vendor/codemirror/codemirror.min.js').then(function() {
            const plugins = [
              '/js/vendor/codemirror/xml.min.js',
              '/js/vendor/codemirror/javascript.min.js',
              '/js/vendor/codemirror/css.min.js',
              '/js/vendor/codemirror/htmlmixed.min.js',
              '/js/vendor/codemirror/matchbrackets.min.js',
              
              // 折叠相关
              '/js/vendor/codemirror/foldcode.min.js',
              '/js/vendor/codemirror/xml-fold.min.js', 
              '/js/vendor/codemirror/foldgutter.min.js',
              '/js/vendor/codemirror/matchtags.min.js', 
              
              // 编辑增强
              '/js/vendor/codemirror/closetag.min.js',
              '/js/vendor/codemirror/closebrackets.min.js',
              '/js/vendor/codemirror/match-highlighter.js', 
              
              // 提示
              '/js/vendor/codemirror/show-hint.min.js',
              '/js/vendor/codemirror/xml-hint.min.js',
              '/js/vendor/codemirror/html-hint.min.js',
              
              // 搜索与全屏
              '/js/vendor/codemirror/dialog.js',
              '/js/vendor/codemirror/searchcursor.js',
              '/js/vendor/codemirror/search.js',
              '/js/vendor/codemirror/jump-to-line.js',
              '/js/vendor/codemirror/fullscreen.js',
              // 模拟VS code
              '/js/vendor/codemirror/comment.min.js',
              '/js/vendor/codemirror/mark-selection.min.js',
              '/js/vendor/codemirror/trailingspace.min.js',
              '/js/vendor/beautify-html.min.js'
            ];
            Promise.all(plugins.map(loadScript)).then(function() {
              resolve();
            });
          });
        });
        return cmLoading;
      }

      const panel = document.createElement('div');
      panel.className = 'page-source-edit-panel';
      panel.id = 'paSourceEditPanel';
      panel.hidden = true;
      panel.innerHTML = `
        <div class="page-source-edit-header">
          <!-- 左侧：文件信息 -->
          <div class="pseh-left">
            <span class="page-source-edit-title" title="${esc(pagePath)}">${esc(pagePath.split('/').pop())}</span>
            <span class="page-source-edit-status" id="paSourceEditStatus">已加载</span>
          </div>

          <!-- 中间偏左：VS Code 风格菜单栏 -->
          <div class="pseh-menu-bar">
            <div class="pseh-menu-item" data-menu="file">
              <span>文件</span>
              <div class="pseh-menu-dropdown">
                <button type="button" class="pseh-menu-btn" id="menuSave">保存</button>
                <button type="button" class="pseh-menu-btn danger" id="menuDelete">删除草稿</button>
                <div class="pseh-menu-sep"></div>
                <button type="button" class="pseh-menu-btn" id="menuClose">关闭</button>
              </div>
            </div>
            <div class="pseh-menu-item" data-menu="view">
              <span>视图</span>
              <div class="pseh-menu-dropdown">
                <button type="button" class="pseh-menu-btn" id="menuPreview">分屏预览</button>
                <button type="button" class="pseh-menu-btn" id="menuFullScreen">切换全屏</button>
                <button type="button" class="pseh-menu-btn" id="menuShortcut">快捷键</button>
              </div>
            </div>
          </div>

          <!-- 中间偏右：编辑摘要 -->
          <div class="pseh-center">
            <input type="text" class="page-source-edit-summary" id="paSourceEditSummary" placeholder="编辑摘要（可选）" maxlength="80" autocomplete="off">
          </div>

          <!-- 右侧：保留一个极简的图标占位，或留空。这里我们用隐藏按钮挂载原有逻辑 -->
          <div class="pseh-right" style="display: none;">
            <button type="button" id="paSourceEditPreview"></button>
            <button type="button" id="paSourceEditSave"></button>
            <button type="button" id="paSourceEditClose"></button>
            <button type="button" id="paSourceEditDelete"></button>
            <button type="button" id="paHeaderShortcutBtn"></button>
            <button type="button" id="paHeaderExitFullBtn"></button>
            <button type="button" id="paShortcutBtn"></button>
            <button type="button" id="paFullScreenBtn"></button>
          </div>
        </div>
        <!-- 新增：VS Code 风格 Tab 栏 -->
        <div class="pseh-tabs-bar" id="paTabsBar"></div>
        <div class="page-source-edit-recovery" id="paSourceEditRecovery" hidden>
          <span>发现未保存的本地内容（<span id="paSourceEditRecoveryTime"></span>）</span>
          <div class="page-source-edit-recovery-actions">
            <button type="button" class="page-source-edit-btn" id="paSourceEditRecoveryDiscard">忽略</button>
            <button type="button" class="page-source-edit-btn primary" id="paSourceEditRecoveryRestore">恢复</button>
          </div>
        </div>
        <div class="page-source-edit-body" id="paSourceEditBody" style="display: flex; flex-direction: row; flex: 1; min-height: 0;">
          <!-- ===== 新增：左侧资源管理器 ===== -->
          <div class="pseh-explorer" id="paExplorer">
            <div class="pseh-explorer-header">
              <span>资源管理器</span>
            </div>
            <div class="pseh-explorer-content" id="paExplorerContent">
              <div class="pseh-tree-folder">
                <span id="paExplorerFolderName">▼ 加载中...</span>
              </div>
              <ul class="pseh-tree-list" id="paExplorerList">
                <!-- 这里由 JS 动态渲染列表 -->
              </ul>
            </div>
            <div class="pseh-explorer-footer">
              <button type="button" class="page-source-edit-btn" id="paNewIteration" style="width: 100%; background: var(--nav-hover-bg);">+ 新建迭代</button>
            </div>
          </div>

          <!-- ===== 右侧工作区 ===== -->
          <div class="page-source-edit-main" id="paSourceEditMain" style="display: flex; flex-direction: column; flex: 1; min-width: 0; height: 100%;">
            
            <!-- 上方：预览区 -->
            <div class="page-source-edit-preview" id="paSourceEditPreviewBox" style="display: none; flex: none; height: 50%; border-bottom: 1px solid var(--border-light);">
              <iframe class="page-source-edit-iframe" id="paSourceEditIframe"
                      sandbox="allow-scripts"
                      title="预览"></iframe>
            </div>
            
            <!-- 中间：水平拖拽分隔条 -->
            <div class="pseh-resizer" id="paResizer" style="display: none;"></div>
            
            <!-- 下方：代码区 -->
            <div class="page-source-edit-editor" id="paSourceEditEditor" style="flex: 1; min-height: 0;"></div>
            
          </div>
        </div>
        <div class="page-source-edit-stats vscode-statusbar" id="paStatusBar">
          <div class="vsb-left">
            <span class="vsb-item" title="总行数">行 <span id="paSourceEditStatsLines">1</span></span>
            <span class="vsb-item" title="总字符数">字符 <span id="paSourceEditStatsChars">0</span></span>
          </div>
          <div class="vsb-right">
            <span class="vsb-item page-source-edit-stats-autosave" id="paSourceEditStatsAutosave"></span>
            <span class="vsb-item" id="paSourceEditCursor" title="光标位置">行 1, 列 1</span>
            <span class="vsb-item" title="缩进大小">空格: <span id="paSourceEditTabSize">2</span></span>
            <span class="vsb-item" title="文件编码">UTF-8</span>
            <span class="vsb-item" title="文件类型">HTML</span>
            <button type="button" class="page-source-edit-shortcut-btn" id="paShortcutBtn" style="display: none;">...</button>
            <button type="button" class="page-source-edit-shortcut-btn" id="paFullScreenBtn" style="display: none;">...</button>
          </div>
        </div>
        <div class="shortcut-modal" id="paShortcutModal" tabindex="-1" hidden>
          <div class="shortcut-box">
            <div class="shortcut-header">
              <span>编辑器快捷键</span>
              <button type="button" class="shortcut-close" id="paShortcutClose">✕</button>
            </div>
            <div class="shortcut-body">
              <div class="shortcut-group">
                <div class="shortcut-title">基础编辑</div>
                <div class="shortcut-row"><span>保存草稿</span> <kbd>Ctrl</kbd> + <kbd>S</kbd></div>
                <div class="shortcut-row"><span>格式化代码</span> <kbd>Shift</kbd> + <kbd>Alt</kbd> + <kbd>F</kbd></div>
                <div class="shortcut-row"><span>注释/取消</span> <kbd>Ctrl</kbd> + <kbd>/</kbd></div>
                <div class="shortcut-row"><span>多光标选中</span> <kbd>Ctrl</kbd> + <kbd>D</kbd></div>
              </div>
              <div class="shortcut-group">
                <div class="shortcut-title">行操作</div>
                <div class="shortcut-row"><span>向上/下移动行</span> <kbd>Alt</kbd> + <kbd>↑</kbd> / <kbd>↓</kbd></div>
                <div class="shortcut-row"><span>向上/下复制行</span> <kbd>Shift</kbd> + <kbd>Alt</kbd> + <kbd>↑</kbd> / <kbd>↓</kbd></div>
                <div class="shortcut-row"><span>快速删除行</span> <kbd>Shift</kbd> + <kbd>Ctrl</kbd> + <kbd>K</kbd></div>
              </div>
              <div class="shortcut-group">
                <div class="shortcut-title">查找与视图</div>
                <div class="shortcut-row"><span>查找 / 替换</span> <kbd>Ctrl</kbd> + <kbd>F</kbd> / <kbd>H</kbd></div>
                <div class="shortcut-row"><span>跳转到行</span> <kbd>Alt</kbd> + <kbd>G</kbd></div>
                <div class="shortcut-row"><span>触发提示</span> <kbd>Ctrl</kbd> + <kbd>Space</kbd></div>
                <div class="shortcut-row"><span>全屏编辑</span> <kbd>F11</kbd></div>
              </div>
            </div>
          </div>
        </div>`;

      container.appendChild(panel);

      const editorBox    = panel.querySelector('#paSourceEditEditor');
      const previewBox   = panel.querySelector('#paSourceEditPreviewBox');
      const previewBtn   = panel.querySelector('#paSourceEditPreview');
      const previewFrame = panel.querySelector('#paSourceEditIframe');
      const statusEl     = panel.querySelector('#paSourceEditStatus');
      // ===== 菜单栏交互逻辑 =====
      const menuItems = panel.querySelectorAll('.pseh-menu-item');
      
      menuItems.forEach(item => {
        const title = item.querySelector('span');
        if (!title) return;

        // 点击菜单标题展开/收起
        title.addEventListener('click', function(e) {
          e.stopPropagation();
          const isOpen = item.classList.contains('open');
          menuItems.forEach(i => i.classList.remove('open'));
          if (!isOpen) item.classList.add('open');
        });

        // 鼠标悬停时自动切换
        title.addEventListener('mouseenter', function() {
          if (document.querySelector('.pseh-menu-item.open')) {
            menuItems.forEach(i => i.classList.remove('open'));
            item.classList.add('open');
          }
        });
      });

      // 点击外部关闭菜单
      document.addEventListener('click', function() {
        menuItems.forEach(i => i.classList.remove('open'));
      });

      // 绑定菜单项事件
      function safeMenuBind(menuId, targetId) {
        const menuBtn = panel.querySelector('#' + menuId);
        const targetBtn = panel.querySelector('#' + targetId);
        if (menuBtn && targetBtn) {
          menuBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            targetBtn.click();
            menuItems.forEach(i => i.classList.remove('open'));
          });
        }
      }

      safeMenuBind('menuSave', 'paSourceEditSave');
      safeMenuBind('menuDelete', 'paSourceEditDelete');
      safeMenuBind('menuClose', 'paSourceEditClose');
      safeMenuBind('menuPreview', 'paSourceEditPreview');
      safeMenuBind('menuFullScreen', 'paFullScreenBtn');
      safeMenuBind('menuShortcut', 'paShortcutBtn');

      const saveBtn      = panel.querySelector('#paSourceEditSave');

      const recoveryBox     = panel.querySelector('#paSourceEditRecovery');
      const recoveryTimeEl  = panel.querySelector('#paSourceEditRecoveryTime');
      const recoveryDiscard = panel.querySelector('#paSourceEditRecoveryDiscard');
      const recoveryRestore = panel.querySelector('#paSourceEditRecoveryRestore');
      const statsCharsEl    = panel.querySelector('#paSourceEditStatsChars');
      const statsLinesEl    = panel.querySelector('#paSourceEditStatsLines');
      const statsAutosaveEl = panel.querySelector('#paSourceEditStatsAutosave');

      const AUTOSAVE_KEY = 'fw:autosave:' + pagePath;
      const AUTOSAVE_DEBOUNCE = 3000;

      const tabsBar = panel.querySelector('#paTabsBar');

      function renderTabs() {
        if (!tabsBar) return;
        
        let html = '';
        
        // 1. 永远存在的主动文件 Tab（不需要关闭按钮）
        html += `
          <div class="pseh-tab active" title="${esc(pagePath)}">
            <span class="tab-icon">📄</span>
            <span>${esc(pagePath.split('/').pop())}</span>
          </div>
        `;

        // 2. 按需出现的预览 Tab
        if (previewOpen) {
          html += `
            <div class="pseh-tab" id="tabPreview">
              <span class="tab-icon">👁️</span>
              <span>预览</span>
              <button type="button" class="tab-close" id="tabClosePreview" title="关闭预览">×</button>
            </div>
          `;
        }

        // 3. 未来如果你加了“组件库”或者“反向链接”，可以在这里继续加 if (...)
        
        tabsBar.innerHTML = html;

        // 绑定预览 Tab 的关闭按钮事件
        const closeBtn = document.getElementById('tabClosePreview');
        if (closeBtn) {
          closeBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            // 模拟点击菜单里的“分屏预览”来关闭它
            previewBtn.click(); 
          });
        }
      }

      let cm = null;                 // CodeMirror 实例
      let cmMarks = [];              // 只读区标记
      let fallbackTa = null;

      let isDirty = false;
      let isLoaded = false;
      let statusTimer = null;
      let autosaveTimer = null;
      let lastForceSave = Date.now();
      let statsTimer = null;
      let pendingLocalContent = null;

      let cachedSkeleton = '';

      let previewOpen = false;
      let previewTimer = null;

      const STYLE_START_MARK  = '<!-- STYLE_START -->';
      const STYLE_END_MARK    = '<!-- STYLE_END -->';
      const EDIT_START_MARK   = '<!-- EDIT_START -->';
      const EDIT_END_MARK     = '<!-- EDIT_END -->';
      const SCRIPT_START_MARK = '<!-- SCRIPT_START -->';
      const SCRIPT_END_MARK   = '<!-- SCRIPT_END -->';

      // ===== 通用读写接口 =====
      function getValue() {
        if (cm) return cm.getValue();
        if (fallbackTa) return fallbackTa.value;
        return '';
      }
      function setValue(v) {
        if (cm) { cm.setValue(v); return; }
        if (fallbackTa) fallbackTa.value = v;
      }

      // ===== 锁定区计算 =====
      function computeLockedRanges(text) {
        const editables = [];
        function findEditable(s, e) {
          const a = text.indexOf(s);
          if (a === -1) return;
          const b = text.indexOf(e, a + s.length);
          if (b === -1) return;
          editables.push([a + s.length, b]);
        }
        findEditable(STYLE_START_MARK, STYLE_END_MARK);
        findEditable(EDIT_START_MARK, EDIT_END_MARK);
        findEditable(SCRIPT_START_MARK, SCRIPT_END_MARK);
        editables.sort(function(x, y) { return x[0] - y[0]; });

        const ranges = [];
        let cursor = 0;
        for (let i = 0; i < editables.length; i++) {
          if (editables[i][0] > cursor) ranges.push([cursor, editables[i][0]]);
          cursor = editables[i][1];
        }
        if (cursor < text.length) ranges.push([cursor, text.length]);
        return ranges;
      }

      // CodeMirror：用 markText 标记只读区
      function updateLockedMarks() {
        if (!cm) return;
        cmMarks.forEach(function(m) { try { m.clear(); } catch (e) {} });
        cmMarks = [];

        const text = cm.getValue();
        const ranges = computeLockedRanges(text);
        ranges.forEach(function(r) {
          try {
            const m = cm.markText(
              cm.posFromIndex(r[0]),
              cm.posFromIndex(r[1]),
              { readOnly: true, className: 'cm-locked' }
            );
            cmMarks.push(m);
          } catch (e) {}
        });
      }

      // Fallback textarea：用 beforeinput 拦
      function bindFallbackLock() {
        if (!fallbackTa) return;
        let lockedRanges = [];
        function isInsideLocked(pos) {
          for (let i = 0; i < lockedRanges.length; i++) {
            const r = lockedRanges[i];
            if (pos > r[0] && pos < r[1]) return true;
          }
          return false;
        }
        function rangeHitsLocked(s, e) {
          for (let i = 0; i < lockedRanges.length; i++) {
            const r = lockedRanges[i];
            if (s < r[1] && e > r[0]) return true;
          }
          return false;
        }
        fallbackTa.addEventListener('beforeinput', function(e) {
          lockedRanges = computeLockedRanges(fallbackTa.value);
          if (!lockedRanges.length) return;
          const s = this.selectionStart, en = this.selectionEnd;
          const type = e.inputType || '';
          if (s !== en) {
            if (rangeHitsLocked(s, en)) e.preventDefault();
            return;
          }
          if (type === 'deleteContentBackward') {
            if (s > 0 && isInsideLocked(s - 1)) e.preventDefault();
          } else if (type === 'deleteContentForward') {
            if (isInsideLocked(s)) e.preventDefault();
          } else if (type.indexOf('insert') === 0) {
            if (isInsideLocked(s)) e.preventDefault();
          }
        });
      }

      // ===== 字数 =====
      function updateStats() {
        clearTimeout(statsTimer);
        statsTimer = setTimeout(function() {
          const text = getValue();
          statsCharsEl.textContent = text.length + ' 字符';
          statsLinesEl.textContent = (text === '' ? 0 : text.split('\n').length) + ' 行';
        }, 500);
      }

      // ===== 本地自动保存 =====
      function writeLocal() {
        try {
          localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({
            content: getValue(),
            ts: Date.now()
          }));
          const t = new Date();
          const pad = function(n) { return String(n).padStart(2, '0'); };
          statsAutosaveEl.textContent = '已保存到本地 ' +
            pad(t.getHours()) + ':' + pad(t.getMinutes()) + ':' + pad(t.getSeconds());
          statsAutosaveEl.classList.remove('flash');
          void statsAutosaveEl.offsetWidth; // 触发重排，重置动画
          statsAutosaveEl.classList.add('flash');
        } catch (e) {}
      }
      function scheduleAutosave() {
        const now = Date.now();
        // 如果距离上次保存超过 15 秒（即使一直在打字），强制保存一次
        if (now - lastForceSave > 15000) {
          writeLocal();
          lastForceSave = now;
          return;
        }
        
        clearTimeout(autosaveTimer);
        autosaveTimer = setTimeout(function() {
          writeLocal();
          lastForceSave = Date.now();
        }, AUTOSAVE_DEBOUNCE);
      }
      function clearLocal() {
        try { localStorage.removeItem(AUTOSAVE_KEY); } catch (e) {}
        statsAutosaveEl.textContent = '';
      }
      function readLocal() {
        try {
          const raw = localStorage.getItem(AUTOSAVE_KEY);
          if (!raw) return null;
          const obj = JSON.parse(raw);
          if (!obj || typeof obj.content !== 'string') return null;
          return obj;
        } catch (e) { return null; }
      }
      function formatTs(ts) {
        const d = new Date(ts);
        const pad = function(n) { return String(n).padStart(2, '0'); };
        return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
               ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
      }

      // ===== 预览 =====
      function buildPreviewHtml() {
        const text = getValue();
        if (!text) return '';
        if (text.indexOf('<!DOCTYPE') === 0 || text.indexOf('<html') !== -1) {
          return text;
        }
        if (!cachedSkeleton) return '';

        function extract(s, e) {
          const a = text.indexOf(s);
          if (a === -1) return null;
          const b = text.indexOf(e, a + s.length);
          if (b === -1) return null;
          return text.slice(a + s.length, b);
        }
        function replaceSec(html, s, e, content) {
          const a = html.indexOf(s);
          if (a === -1) return html;
          const b = html.indexOf(e, a + s.length);
          if (b === -1) return html;
          return html.slice(0, a + s.length) + '\n' + content + '\n' + html.slice(b);
        }

        let html = cachedSkeleton;
        const st = extract(STYLE_START_MARK, STYLE_END_MARK);
        const ed = extract(EDIT_START_MARK, EDIT_END_MARK);
        const sc = extract(SCRIPT_START_MARK, SCRIPT_END_MARK);
        if (st !== null) html = replaceSec(html, STYLE_START_MARK, STYLE_END_MARK, st);
        if (ed !== null) html = replaceSec(html, EDIT_START_MARK, EDIT_END_MARK, ed);
        if (sc !== null) html = replaceSec(html, SCRIPT_START_MARK, SCRIPT_END_MARK, sc);
        // 【修复】注入 <base>，让相对路径正常解析
        // 草稿都在 /drafts/ 目录下，所以 base 指向 /drafts/
        const injectHead = `<base href="${location.origin}/drafts/">`;
        html = html.replace('<head>', '<head>' + injectHead);

        // 拦截 a 标签
        const injectScript = `
          <script>
            document.addEventListener('click', function(e) {
              const a = e.target.closest('a');
              if (a && a.getAttribute('href') && !a.getAttribute('href').startsWith('#')) {
                e.preventDefault();
              }
            });
          <\/script>
        `;
        
        if (html.indexOf('</body>') !== -1) {
          html = html.replace('</body>', injectScript + '</body>');
        } else {
          html += injectScript; // 【修复】如果没有 body，直接追加到末尾
        }

        return html;
      }
      function refreshPreview() {
        if (!previewOpen) return;
        const html = buildPreviewHtml();
        if (!html) {
          previewFrame.srcdoc = '<p style="padding:20px;font-family:sans-serif;color:#888;">暂无可预览内容</p>';
          return;
        }
        previewFrame.srcdoc = html;
      }
      function schedulePreview() {
        if (!previewOpen) return;
        clearTimeout(previewTimer);
        previewTimer = setTimeout(refreshPreview, 600);
      }

      // 获取拖拽相关 DOM
      const resizerEl = panel.querySelector('#paResizer');

      previewBtn.addEventListener('click', function() {
        previewOpen = !previewOpen;
        
        if (previewOpen) {
          previewBox.style.display = 'block';
          resizerEl.style.display = 'block';
          previewBox.style.height = '50%';
          previewBtn.classList.add('active');
        } else {
          previewBox.style.display = 'none';
          resizerEl.style.display = 'none';
          previewBtn.classList.remove('active');
        }

        // 【新增】重新渲染 Tabs
        renderTabs();

        if (previewOpen) refreshPreview();
        requestAnimationFrame(() => { if (cm) cm.refresh(); });
      });

      // 初始化时渲染一次
      renderTabs();

      // ===== 上下拖拽逻辑 =====
      let isDragging = false;

      resizerEl.addEventListener('pointerdown', function(e) {
        isDragging = true;
        resizerEl.classList.add('is-dragging');
        e.preventDefault(); 
        resizerEl.setPointerCapture(e.pointerId);
      });

      resizerEl.addEventListener('pointermove', function(e) {
        if (!isDragging) return;
        
        const containerRect = panel.querySelector('.page-source-edit-main').getBoundingClientRect();
        
        // 计算鼠标距离容器顶部的距离，作为预览区的高度
        let newHeight = e.clientY - containerRect.top;
        
        // 上下限制：防止预览区太大或太小
        const minHeight = 30;
        const maxHeight = containerRect.height - 30;
        
        if (newHeight < minHeight) newHeight = minHeight;
        if (newHeight > maxHeight) newHeight = maxHeight;

        previewBox.style.height = newHeight + 'px';
        
        // 高度变化，实时刷新 CodeMirror
        if (cm) cm.refresh();
      });

      resizerEl.addEventListener('pointerup', function(e) {
        if (isDragging) {
          isDragging = false;
          resizerEl.classList.remove('is-dragging');
          resizerEl.releasePointerCapture(e.pointerId);
        }
      });

      // ===== 状态标记 =====
      function markDirty() {
        isDirty = true;
        clearTimeout(statusTimer);
        statusTimer = setTimeout(function() { statusEl.textContent = '未保存'; }, 300);
      }

      // ===== 编辑区变化处理（CodeMirror 和 fallback 共用）=====
      let composing = false;
      function onEditorChanged() {
        updateLockedMarks();
        updateStats();
        scheduleAutosave();
        if (composing) return;
        markDirty();
        schedulePreview();
      }

      // 注册自定义代码片段
      if (window.CodeMirror && !CodeMirror.hint['fw-snippet']) {
        CodeMirror.registerHelper("hint", "fw-snippet", function(cm) {
          const token = cm.getTokenAt(cm.getCursor());
          const word = token.string || ''; // 防止 null
          const snippets = {
            '!': '<!DOCTYPE html>\n<html lang="zh-CN" data-theme="dark">\n...</html>',
            'rating': '<rating-card kind="survival"...>\n...</rating-card>',
            'tabs': '<div class="wiki-tabs">\n...</div>'
          };
          
          const list = [];
          for (const key in snippets) {
            // 【修复】只要匹配开头，或者用户输入了单个特殊字符，就弹出来
            if (key.startsWith(word) || word === '!') {
              list.push({ text: snippets[key], displayText: key + ' (片段)' });
            }
          }
          return { list: list, from: CodeMirror.Pos(cm.getCursor().line, cm.getCursor().ch - word.length), to: cm.getCursor() };
        });
      }

      // ===== 初始化编辑器 =====
      function initEditor(initialContent) {
        const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        const tabSize = (cu && cu.tab_size) || 2;

        // 显示在底部状态栏
        const tabSizeEl = document.getElementById('paSourceEditTabSize');
        if (tabSizeEl) tabSizeEl.textContent = tabSize;

        if (window.CodeMirror) {
          editorBox.innerHTML = '';
          cm = window.CodeMirror(editorBox, {
            value: initialContent,
            mode: 'htmlmixed',
            lineNumbers: true,
            matchBrackets: true,
            matchTags: { bothTags: true },
            autoCloseTags: true,
            autoCloseBrackets: true,
            foldGutter: true,
            gutters: ["CodeMirror-linenumbers", "CodeMirror-foldgutter"],
            indentUnit: tabSize,
            tabSize: tabSize,
            indentWithTabs: false,
            lineWrapping: false,
            styleActiveLine: true,
            highlightSelectionMatches: { minChars: 2, wordsOnly: false, annotateScrollbar: true },
            showTrailingSpace: true,
            scrollPastEnd: 0.5,
            cursorBlinkRate: 530,
            
            // 【修复 1】合并原生提示与自定义片段
            hintOptions: {
              hint: function(cm, _options) {
                let result = { list: [], from: cm.getCursor() };
                const htmlHints = CodeMirror.hint.html(cm);
                const snippetHints = CodeMirror.hint['fw-snippet'](cm);
                if (htmlHints) { result.list = result.list.concat(htmlHints.list); result.from = htmlHints.from; }
                if (snippetHints) { result.list = result.list.concat(snippetHints.list); if (!htmlHints) result.from = snippetHints.from; }
                return result;
              }
            },
            
            extraKeys: {
              "Ctrl-Space": "autocomplete",
              "Ctrl-F": "findPersistent",
              "Cmd-F": "findPersistent",
              "Ctrl-H": "replace",
              "Alt-G": "jumpToLine",
              "Ctrl-S": function() { save(); return false; },
              "Cmd-S": function() { save(); return false; },
              
              "Ctrl-/": "toggleComment",
              "Cmd-/": "toggleComment",
              "Shift-Alt-Up": "duplicateLine",
              "Shift-Alt-Down": "duplicateLine",
              "Alt-Up": "swapLineUp",
              "Alt-Down": "swapLineDown",
              "Shift-Ctrl-K": "deleteLine",
              
              // 【修复 2 & 3】本地化格式化 + 保护撤销栈
              "Shift-Alt-F": function(cm) {
                if (typeof window.html_beautify === 'function') {
                  const formatted = window.html_beautify(cm.getValue(), { indent_size: tabSize, wrap_line_length: 0 });
                  const lastLine = cm.lastLine();
                  const lastCh = cm.getLine(lastLine).length;
                  // 用 replaceRange 代替 setValue，保证 Ctrl-Z 可撤销
                  cm.replaceRange(formatted, { line: 0, ch: 0 }, { line: lastLine, ch: lastCh }, "+format");
                  markDirty();
                  schedulePreview();
                } else {
                  alert('格式化插件还未加载完毕');
                }
              }
            }
          });

          // 【进阶 5】Ctrl + 滚轮 缩放字体
          cm.getWrapperElement().addEventListener('wheel', function(e) {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              const current = parseInt(cm.getWrapperElement().style.fontSize || "13", 10);
              const delta = e.deltaY > 0 ? -1 : 1;
              const next = Math.max(10, Math.min(24, current + delta));
              cm.getWrapperElement().style.fontSize = next + 'px';
              cm.refresh();
            }
          }, { passive: false });
          // 底层拦截 Ctrl-D，彻底阻止浏览器原生加入书签的行为
          cm.on('keydown', function(instance, e) {
            if ((e.ctrlKey || e.metaKey) && e.key === 'd') {
              e.preventDefault(); // 绝杀
              instance.execCommand("selectNextOccurrence");
            }
          });
          // ===== 内联注入智能缩进线 =====
          cm.addOverlay({
            token: function(stream) {
              if (stream.sol()) {
                var start = stream.pos;
                stream.eatSpace();
                if (stream.pos > start) {
                  // 返回类名，触发 CSS 渲染
                  return "cm-indent-guides";
                }
              }
              stream.skipToEnd();
              return null;
            }
          }, { opaque: false });
          cm.on('change', onEditorChanged);
          // 监听光标移动，实时更新底部“行,列”显示
          cm.on('cursorActivity', function() {
            const pos = cm.getCursor();
            const cursorEl = document.getElementById('paSourceEditCursor');
            if (cursorEl) {
              cursorEl.textContent = '行 ' + (pos.line + 1) + ', 列 ' + (pos.ch + 1);
            }
          });
          // 监听 CodeMirror 全屏状态变化（兼容按 Esc 退出）
          cm.on("optionChange", function(instance, option, value) {
            if (option === "fullScreen") {
              const btn = panel.querySelector('#paFullScreenBtn');
              if (btn) {
                // 只替换最后的文字节点，保留前面的 SVG 图标
                if (value) {
                  btn.innerHTML = btn.innerHTML.replace(/全屏$/, '退出');
                  btn.title = '退出全屏';
                } else {
                  btn.innerHTML = btn.innerHTML.replace(/退出$/, '全屏');
                  btn.title = '全屏';
                  // 【新增】如果是按 Esc 退出的，也要解锁横屏
                  try {
                    if (screen.orientation && screen.orientation.unlock) {
                      screen.orientation.unlock();
                    }
                  } catch (e) {}
                }
              }
            }
          });
          cm.on('compositionstart', function() { composing = true; });
          cm.on('compositionend', function() { composing = false; onEditorChanged(); });
          updateLockedMarks();

          // 【终极修复】延迟强制定型尺寸，并滚回顶部
          setTimeout(function() {
            if (cm) {
              cm.setSize('100%', '500px');
              cm.refresh();
              cm.scrollTo(0, 0); // 防止内容被推到极下方
            }
          }, 100);
        } else {
          // Fallback：普通 textarea
          editorBox.innerHTML = '<textarea class="page-source-edit-textarea" id="paSourceEditTextarea" spellcheck="false"></textarea>';
          fallbackTa = document.getElementById('paSourceEditTextarea');
          fallbackTa.value = initialContent;
          bindFallbackLock();
          fallbackTa.addEventListener('compositionstart', function() { composing = true; });
          fallbackTa.addEventListener('compositionend', function() { composing = false; onEditorChanged(); });
          fallbackTa.addEventListener('input', onEditorChanged);
          fallbackTa.addEventListener('keydown', function(e) {
            if (e.key === 'Tab') {
              e.preventDefault();
              const indent = new Array(tabSize + 1).join(' ');
              const s = this.selectionStart, en = this.selectionEnd;
              this.value = this.value.slice(0, s) + indent + this.value.slice(en);
              this.selectionStart = this.selectionEnd = s + indent.length;
              onEditorChanged();
            }
            if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
              e.preventDefault(); save();
            }
          });
          fallbackTa.style.height = 'auto';
          fallbackTa.style.height = fallbackTa.scrollHeight + 'px';
        }
        // 添加 ResizeObserver 监听容器尺寸变化
        if (window.ResizeObserver) {
          const ro = new ResizeObserver(function() {
            if (cm) cm.refresh();
          });
          ro.observe(editorBox);
        }
          // 【修复】动态计算行号宽度，赋给 CSS 变量（加防抖，防狂敲回车卡顿）
          let gutterTimer = null;
          function updateGutterWidth() {
            clearTimeout(gutterTimer);
            gutterTimer = setTimeout(function() {
              if (!cm) return;
              const gutter = cm.getGutterElement();
              if (gutter) {
                // 尽量取行号内容的宽度，+4px 是为了留出间距
                const lineNumbers = gutter.querySelector('.CodeMirror-linenumber');
                const w = lineNumbers ? lineNumbers.parentNode.offsetWidth : gutter.offsetWidth;
                editorBox.style.setProperty('--cm-gutter-width', (w + 4) + 'px');
              }
            }, 100); // 100ms 防抖
          }

          updateGutterWidth();
          
          // 当代码行数变化导致行号变宽时（比如从 99 变 100），重新计算
          cm.on('change', updateGutterWidth);
          
          // 当使用 Ctrl+滚轮 缩放字体时，也重新计算
          cm.getWrapperElement().addEventListener('wheel', function(e) {
            if (e.ctrlKey || e.metaKey) {
              // ... 你原有的滚轮缩放代码 ...
              updateGutterWidth(); 
            }
          }, { passive: false });
      }

      function focusEditor() {
        if (cm) cm.focus();
        else if (fallbackTa) fallbackTa.focus();
      }
      function refreshEditorLayout() {
        if (cm) cm.refresh();
      }

      async function openPanel() {
        // 自动折叠左侧边栏
        document.documentElement.classList.add('sidebar-collapsed');
        
        panel.hidden = false;

        // 【新增】打开面板时自动进入全屏模式
        // 延迟一点点，确保 DOM 已经渲染，且避免和移动端的弹窗逻辑冲突
        setTimeout(() => {
          if (!panel.classList.contains('is-fullscreen')) {
            // 找到那个隐藏的全屏按钮，触发它的点击事件
            const fsBtn = panel.querySelector('#paFullScreenBtn');
            if (fsBtn) fsBtn.click();
          }
        }, 50);

        // ===== 1.6 移动端体验优化弹窗 =====
        const ua = navigator.userAgent.toLowerCase();
        const isMobileUA = /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini|mobile/i.test(ua);
        
        if (isMobileUA) {
          const isLandscape = window.innerWidth > window.innerHeight;
          // 开启“请求桌面网站”后，手机视口宽度通常会强制放大到 980px 左右
          const isDesktopMode = window.innerWidth >= 768; 
          const hasShownHint = sessionStorage.getItem('fw:editor:hint_shown');

          if (!hasShownHint) {
            if (!isDesktopMode) {
              // 情况 1：未开启电脑版
              const proceed = await window.fw.ui.confirm(
                '本编辑器不提供手机端排版适配。\n\n当前未开启浏览器的【请求桌面网站（电脑版）】模式。在此状态下，代码缩进和长行会被完全破坏，无法正常编写 HTML。',
                { 
                  title: '关闭全屏', 
                  type: 'danger', 
                  okLabel: '仍然进入', 
                  cancelLabel: '我去开启电脑版' 
                }
              );
              
              if (!proceed) {
                panel.hidden = true; // 直接关闭面板，逼用户去开电脑版
                return;
              }
            } else if (!isLandscape) {
              // 情况 2：开启了电脑版，但没横屏
              const proceed = await window.fw.ui.confirm(
                '你已开启电脑版，但当前处于竖屏。\n\n为了获得足够的代码宽度，建议开启横屏。',
                { title: '建议横屏', type: 'warn', okLabel: '一键全屏横屏', cancelLabel: '保持竖屏' }
              );
              if (proceed) {
                setTimeout(() => { panel.querySelector('#paFullScreenBtn').click(); }, 100);
              }
            }
            // 记录已提示，防止每次进都弹
            sessionStorage.setItem('fw:editor:hint_shown', '1');
          }
        }

        if (isLoaded) {
          refreshEditorLayout();
          focusEditor();
          return;
        }

        statusEl.textContent = '加载中…';

        // 并行：加载 CodeMirror + 拉内容
        const [cmErr, contentRes] = await Promise.all([
          loadCodeMirror().catch(function(e) { return e; }),
          fetch('/api/page-content?path=' + encodeURIComponent(pagePath), {
            credentials: 'same-origin'
          }).then(function(r) { return r.json(); }).catch(function(e) { return { error: e.message }; })
        ]);

        if (cmErr) {
          console.warn('[initSourceEditor] CodeMirror 加载失败，降级到 textarea:', cmErr.message);
          statusEl.textContent = 'CodeMirror 加载失败，已降级';
        }

        if (!contentRes || typeof contentRes.content !== 'string') {
          statusEl.textContent = '加载失败：' + ((contentRes && contentRes.error) || '未知错误');
          return;
        }

        cachedSkeleton = contentRes.content;

        const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        const showFrame = !cu || cu.show_frame !== false;

        // 辅助函数：给多行文本加上前缀空格
        function indentText(text, spaces) {
          if (!text) return '';
          const pad = ' '.repeat(spaces);
          return text.split('\n').map(line => line.trim() ? pad + line : '').join('\n');
        }

        let serverContent;
        if (showFrame) {
          serverContent = contentRes.content;
        } else {
          const parts = [];
          // 在标记内部加入换行和缩进，让编辑器里的代码看起来是排版过的
          if (contentRes.hasStyleBoundary) {
            parts.push(STYLE_START_MARK);
            parts.push(indentText((contentRes.style || '').trim(), 2));
            parts.push(STYLE_END_MARK);
          }
          if (contentRes.hasEditBoundary) {
            parts.push(EDIT_START_MARK);
            parts.push(indentText((contentRes.editable || '').trim(), 2));
            parts.push(EDIT_END_MARK);
          }
          if (contentRes.hasScriptBoundary) {
            parts.push(SCRIPT_START_MARK);
            parts.push(indentText((contentRes.script || '').trim(), 2));
            parts.push(SCRIPT_END_MARK);
          }
          // 用两个换行分隔不同的块
          serverContent = parts.join('\n\n');
        }

        // 初始化编辑器（CodeMirror 或 fallback）
        initEditor(serverContent);

        // 检查本地恢复
        const local = readLocal();
        if (local && local.content !== serverContent) {
          pendingLocalContent = local;
          recoveryTimeEl.textContent = formatTs(local.ts);
          recoveryBox.hidden = false;
        } else if (local) {
          clearLocal();
        }

        isLoaded = true;
        isDirty = false;
        statusEl.textContent = '已加载';
        updateStats();
        
        // 【修复黑屏】等 DOM 渲染完毕，再唤醒编辑器
        setTimeout(function() { if (cm) cm.refresh(); }, 100);
        setTimeout(function() { if (cm) cm.refresh(); }, 500);

        focusEditor();
      }

      async function closePanel(force) {
        if (isDirty && !force) {
          const ok = await window.fw.ui.confirm('有未保存的修改，确定关闭？', { type: 'warn' });
          if (ok) closePanel(true);
          return;
        }
        panel.hidden = true;
        isDirty = false;
      }

      // ===== 保存 =====
      async function save() {
        saveBtn.disabled = true;
        saveBtn.textContent = '保存中…';
        statusEl.textContent = '';

        try {
          const text = getValue();
          const payload = { path: pagePath };

          function extract(s, e) {
            const a = text.indexOf(s);
            if (a === -1) return null;
            const b = text.indexOf(e, a + s.length);
            if (b === -1) return null;
            let content = text.slice(a + s.length, b);
            
            // 去除首尾的多余换行
            content = content.replace(/^\n+|\n+$/g, '');
            
            // 自动检测并去掉整体缩进，防止把界面上的视觉空格写进源码
            const lines = content.split('\n');
            let minIndent = Infinity;
            lines.forEach(line => {
              if (!line.trim()) return; // 忽略空行
              const match = line.match(/^(\s*)/);
              if (match) minIndent = Math.min(minIndent, match[1].length);
            });
            if (minIndent > 0 && minIndent !== Infinity) {
              content = lines.map(line => line.slice(minIndent)).join('\n');
            }
            
            return content;
          }
          const st = extract(STYLE_START_MARK, STYLE_END_MARK);
          const ed = extract(EDIT_START_MARK, EDIT_END_MARK);
          const sc = extract(SCRIPT_START_MARK, SCRIPT_END_MARK);

          if (st !== null) payload.style = st;
          if (ed !== null) payload.editable = ed;
          if (sc !== null) payload.script = sc;
          if (st === null && ed === null && sc === null) payload.content = text;

          const summaryEl = document.getElementById('paSourceEditSummary');
          const editSummary = summaryEl ? summaryEl.value.trim() : '';
          if (editSummary) payload.editSummary = editSummary;

          const r = await fetch('/api/page-content', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const data = await r.json();
          if (r.ok && data.success) {
            isDirty = false;
            clearLocal();
            statusEl.textContent = '已保存';
            let msg = '已保存。\n\nCloudflare Pages 正在重新部署，约 1 分钟后刷新页面即可看到。';
            if (data.withdrawnReview) {
              msg += '\n\n⚠ 该草稿原本在审核中。因为你的修改，审核已被自动撤回。\n\n改完后请重新提交审核。';
            }
            await window.fw.ui.alert(msg, { type: 'success' });
            closePanel(true);
          } else {
            await window.fw.ui.alert('保存失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
          }
        } catch (e) {
          await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = '保存';
        }
      }

      // ===== 恢复 / 忽略 =====
      recoveryRestore.addEventListener('click', function() {
        if (!pendingLocalContent) return;
        setValue(pendingLocalContent.content);
        if (cm) updateLockedMarks();
        updateStats();
        markDirty();
        schedulePreview();
        recoveryBox.hidden = true;
        pendingLocalContent = null;
        statusEl.textContent = '已恢复本地内容（未保存）';
      });

      recoveryDiscard.addEventListener('click', function() {
        clearLocal();
        recoveryBox.hidden = true;
        pendingLocalContent = null;
      });

      // ===== 设备检测 =====
      const ua = navigator.userAgent.toLowerCase();
      const isMobileUA = /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini|mobile/i.test(ua);
      
      // 只要设备支持触控，且屏幕宽度不超过 1024（覆盖了手机请求桌面版的情况）
      const isTouch = (navigator.maxTouchPoints > 0) || ('ontouchstart' in window);
      const isTouchScreen = isTouch && window.innerWidth <= 1024;
      
      // 最终判定：只要 UA 是手机，或者它是小尺寸触控设备
      const isTouchDevice = isMobileUA || isTouchScreen;
      
      const fullScreenBtn = panel.querySelector('#paFullScreenBtn');
      const shortcutBtnEl = panel.querySelector('#paShortcutBtn');
      const headerShortcutBtn = panel.querySelector('#paHeaderShortcutBtn');
      const headerExitFullBtn = panel.querySelector('#paHeaderExitFullBtn');
      headerExitFullBtn.addEventListener('click', function() {
        // 模拟点击底部的全屏按钮来触发退出
        fullScreenBtn.click();
      });

      // ===== 绑定手写全屏逻辑 =====
      if (fullScreenBtn) {
        fullScreenBtn.addEventListener('click', async function() {
          const isFull = panel.classList.contains('is-fullscreen');
          
          if (!isFull) {
            // 给 body 加标记，用于控制全局层级
            document.body.classList.add('editor-fullscreen-active');
            // --- 进入全屏 ---
            panel.classList.add('is-fullscreen');
            document.documentElement.classList.add('sidebar-collapsed'); // 强制收起侧栏
            
            fullScreenBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" style="vertical-align: -2px; margin-right: 4px;"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>退出';
            fullScreenBtn.title = '退出全屏';
            
            if (headerExitFullBtn) headerExitFullBtn.style.display = 'inline-block';
            if (headerShortcutBtn && !isTouchDevice) headerShortcutBtn.style.display = 'inline-block';
            
            try {
              if (screen.orientation && screen.orientation.lock) {
                await screen.orientation.lock('landscape');
              }
            } catch (e) {}
          } else {
            // 移除 body 标记
            document.body.classList.remove('editor-fullscreen-active');
            // --- 退出全屏 ---
            panel.classList.remove('is-fullscreen');
            
            fullScreenBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" style="vertical-align: -2px; margin-right: 4px;"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"></path></svg>全屏';
            fullScreenBtn.title = '全屏';
            
            if (headerExitFullBtn) headerExitFullBtn.style.display = 'none';
            if (headerShortcutBtn) headerShortcutBtn.style.display = 'none';
            
            try {
              if (screen.orientation && screen.orientation.unlock) {
                screen.orientation.unlock();
              }
            } catch (e) {}
          }
          
          setTimeout(() => { if (cm) cm.refresh(); }, 300);
        });
      }

      // ===== 绑定头部退出全屏按钮 =====
      if (headerExitFullBtn) {
        headerExitFullBtn.addEventListener('click', function() {
          if (panel.classList.contains('is-fullscreen')) {
            fullScreenBtn.click();
          }
        });
      }

      // ===== 绑定头部快捷键按钮（触发底部的弹窗） =====
      if (headerShortcutBtn) {
        headerShortcutBtn.addEventListener('click', function() {
          if (shortcutBtnEl) shortcutBtnEl.click();
        });
      }

      // ===== 根据设备决定底部按钮的显示状态 =====
      if (isTouchDevice) {
        // 手机/平板：显示全屏按钮，隐藏快捷键
        if (fullScreenBtn) {
          fullScreenBtn.style.display = 'inline-flex';
          fullScreenBtn.style.alignItems = 'center';
        }
        if (shortcutBtnEl) shortcutBtnEl.style.display = 'none';
      } else {
        // 桌面设备：显示全屏按钮，也显示快捷键按钮
        if (fullScreenBtn) {
          fullScreenBtn.style.display = 'inline-flex';
          fullScreenBtn.style.alignItems = 'center';
        }
        if (shortcutBtnEl) {
          shortcutBtnEl.style.display = 'inline-flex';
          shortcutBtnEl.style.alignItems = 'center';
        }
      }

      // ===== 快捷键弹窗逻辑 =====
      const shortcutBtn = panel.querySelector('#paShortcutBtn');
      const shortcutModal = panel.querySelector('#paShortcutModal');
      const shortcutClose = panel.querySelector('#paShortcutClose');

      if (shortcutBtn && shortcutModal) {
        // 抽离关闭逻辑，确保关闭时焦点还给编辑器
        function closeShortcutModal() {
          shortcutModal.hidden = true;
          if (cm) cm.focus();
        }

        shortcutBtn.addEventListener('click', function(e) {
          e.preventDefault();
          shortcutModal.hidden = false;
        });
        shortcutClose.addEventListener('click', closeShortcutModal);
        shortcutModal.addEventListener('click', function(e) {
          if (e.target === shortcutModal) closeShortcutModal();
        });
        // 按 Esc 也能关闭弹窗
        document.addEventListener('keydown', function(e) {
          if (e.key === 'Escape' && !shortcutModal.hidden) {
            closeShortcutModal();
          }
        });
      }

      btn.addEventListener('click', function(e) {
        e.preventDefault();
        // 使用 setTimeout 让点击事件完全触发完，防止内部报错阻断后续代码
        setTimeout(() => { openPanel(); }, 0);
      });

      // ===== 删除草稿 =====
      const deleteBtn = document.getElementById('paSourceEditDelete');
      if (deleteBtn) {
        deleteBtn.addEventListener('click', async function() {
          const ok = await window.fw.ui.confirm(
            '确定删除这个草稿？\n\n草稿文件会被永久删除，无法恢复。',
            { title: '删除草稿', type: 'danger', okLabel: '删除' }
          );
          if (!ok) return;

          if (isDirty) {
            const ok2 = await window.fw.ui.confirm(
              '你还有未保存的修改，删除后将一并丢失。',
              { title: '再次确认', type: 'danger', okLabel: '确认删除' }
            );
            if (!ok2) return;
          }

          deleteBtn.disabled = true;
          deleteBtn.textContent = '删除中…';

          try {
            const r = await fetch('/api/delete-page', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: pagePath })
            });
            const data = await r.json();
            if (r.ok && data.success) {
              isDirty = false;
              await window.fw.ui.alert('草稿已删除。', { type: 'success' });
              location.href = '/sandbox/search';
            } else {
              await window.fw.ui.alert('删除失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
              deleteBtn.disabled = false;
              deleteBtn.textContent = '删除草稿';
            }
          } catch (e) {
            await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
            deleteBtn.disabled = false;
            deleteBtn.textContent = '删除草稿';
          }
        });
      }

      window.addEventListener('beforeunload', function(e) {
        if (!panel.hidden && isDirty) e.preventDefault();
      });
    })();
  }

  window.fw.pageActions.source = { register: register };
})();


// ============================================================
// 子模块：评分面板 + 反向链接
// ============================================================

(function() {
  'use strict';
  window.fw = window.fw || {};
  window.fw.pageActions = window.fw.pageActions || {};

  function register(ctx) {
    const fw = window.fw;
    const pagePath = ctx.pagePath;
    const esc = ctx.esc;
    const closeAllBlocks = ctx.closeAllBlocks;

    // 草稿页没有评分按钮 → 整个评分模块跳过初始化（含 rate panel）
    const _rateBtnProbe = document.getElementById('paRate');
    if (!_rateBtnProbe) {
      // 但 backlinks 仍需初始化（草稿页隐藏了按钮，但函数调用不冲突）
      initBacklinks();
      return;
    }

    const rateBtn = _rateBtnProbe;
    const ratePanel = document.getElementById('paRatePanel');
    const rateScoreEl = document.getElementById('paRateScore');
    const rateUpBtn = document.getElementById('paRateUp');
    const rateDownBtn = document.getElementById('paRateDown');
    const rateNoneBtn = document.getElementById('paRateNone');
    const rateRatersToggle = document.getElementById('paRateRatersToggle');
    const rateRatersBox = document.getElementById('paRateRaters');

    let rateData = null;
    let rateLoaded = false;
    let ratersOpen = false;

    function renderRate() {
      if (!rateData) { rateScoreEl.textContent = '…'; return; }

      const s = Number(rateData.score) || 0;
      const count = Number(rateData.count) || 0;

      // 分数：无人评分 → "无"；否则显示带符号的总分
      if (count === 0) {
        rateScoreEl.textContent = '无';
      } else {
        rateScoreEl.textContent = s > 0 ? '+' + s : String(s);
      }

      // 我的评分状态：null 未评 / 1 / 0 / -1
      const my = rateData.myRating;
      rateUpBtn.classList.toggle('active', my === 1);
      rateUpBtn.classList.toggle('up', my === 1);
      rateDownBtn.classList.toggle('active', my === -1);
      rateDownBtn.classList.toggle('down', my === -1);
      rateNoneBtn.classList.toggle('active', my === 0);

      const raters = Array.isArray(rateData.raters) ? rateData.raters : [];
      const label = ' 为此页评分的人（' + raters.length + '）';
      rateRatersToggle.textContent = (ratersOpen ? '−' : '+') + label;

      if (!ratersOpen) return;

      if (!raters.length) {
        rateRatersBox.innerHTML = '<div class="rate-raters-empty">还没有人评分</div>';
        return;
      }

      rateRatersBox.innerHTML = raters.map(function(r) {
        let cls, display;
        if (r.rating === 1)       { cls = 'up';      display = '+1'; }
        else if (r.rating === -1) { cls = 'down';    display = '-1'; }
        else                      { cls = 'neutral'; display = '✕';  }

        let nameHtml;
        if (r.username && typeof window.fw.displayName === 'function') {
          nameHtml = window.fw.displayName(r.username, r.userId);
        } else if (r.username) {
          nameHtml = esc(r.username);
        } else {
          nameHtml = '<span class="deleted-user">de-registered</span>';
        }
        return `<div class="rate-rater"><span class="rate-rater-name">${nameHtml}</span><span class="rate-rater-score ${cls}">${display}</span></div>`;
      }).join('');
    }

    async function loadRateData() {
      rateScoreEl.textContent = '…';
      try {
        const r = await fetch('/api/page-ratings?path=' + encodeURIComponent(pagePath), {
          credentials: 'same-origin'
        });
        const d = await r.json();
        if (r.ok) {
          rateData = d;
          rateLoaded = true;
          renderRate();
        } else {
          rateScoreEl.textContent = '—';
        }
      } catch (e) {
        rateScoreEl.textContent = '—';
      }
    }

    rateBtn.addEventListener('click', function() {
      const willOpen = ratePanel.hidden;
      closeAllBlocks('paRatePanel');
      if (!willOpen) { ratePanel.hidden = true; return; }
      ratePanel.hidden = false;
      if (!rateLoaded) loadRateData();
      else renderRate();
    });

    function submitRating(rating) {
      const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
      if (!cu) { if (window.fw.openAuth) window.fw.openAuth('login'); return; }

      // 点已选中的评分 → 取消（发 null）
      // 点未选中的 → 设置该评分（+1 / 0 / -1 都是有效评分）
      const send = (rateData && rateData.myRating === rating) ? null : rating;

      (async function() {
        try {
          const r = await fetch('/api/page-ratings', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath, rating: send })
          });
          const data = await r.json();
          if (r.ok) {
            rateData = {
              score: data.score,
              count: data.count,
              myRating: data.myRating,
              raters: data.raters
            };
            rateLoaded = true;
            renderRate();
          } else {
            fw.ui.alert('评分失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
          }
        } catch (e) {
          fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }
      })();
    }

    rateUpBtn.addEventListener('click', function() { submitRating(1); });
    rateDownBtn.addEventListener('click', function() { submitRating(-1); });
    rateNoneBtn.addEventListener('click', function() { submitRating(0); });

    rateRatersToggle.addEventListener('click', function() {
      ratersOpen = !ratersOpen;
      rateRatersBox.hidden = !ratersOpen;

      const n = rateData && Array.isArray(rateData.raters) ? rateData.raters.length : 0;
      rateRatersToggle.textContent =
        (ratersOpen ? '−' : '+') + ' 为此页评分的人（' + n + '）';

      if (ratersOpen) renderRate();
    });

    function initBacklinks() {
    const backlinksBtn = document.getElementById('paBacklinks');
    const backlinksPanel = document.getElementById('paBacklinksPanel');
    if (!backlinksBtn || !backlinksPanel) return;
    let backlinksLoaded = false;

    function renderBacklinks(links) {
      const head = '<div class="backlinks-title">反向链接（' + links.length + '）</div>';

      if (!links.length) {
        backlinksPanel.innerHTML = head +
          '<div class="backlinks-empty">暂无页面链接到本页</div>';
        return;
      }

      backlinksPanel.innerHTML = head +
        '<ul class="backlinks-list">' +
          links.map(function(l) {
            const p = String(l.path || '').replace(/^\//, '');
            const title = fw.util.stripHtml(l.title || p);
            let authorHtml = '';
            if (l.authorDeleted) {
              authorHtml = '<span class="backlink-author deleted-user">de-registered</span>';
            } else if (l.author) {
              const nameHtml = (typeof window.fw.displayName === 'function')
                ? window.fw.displayName(l.author, l.authorId)
                : esc(l.author);
              authorHtml = '<span class="backlink-author">' + nameHtml + '</span>';
            }
            return `<li><a href="/${esc(p)}"><span class="backlink-title">${esc(title)}</span>${authorHtml}</a></li>`;
          }).join('') +
        '</ul>';
    }

    backlinksBtn.addEventListener('click', function() {
      const willOpen = backlinksPanel.hidden;
      closeAllBlocks('paBacklinksPanel');
      if (!willOpen) { backlinksPanel.hidden = true; return; }
      backlinksPanel.hidden = false;
      if (backlinksLoaded) return;

      backlinksPanel.innerHTML =
        '<div class="backlinks-title">反向链接</div>' +
        '<div class="backlinks-loading">正在加载…</div>';

      (async function() {
        try {
          const r = await fetch('/api/backlinks?path=' + encodeURIComponent(pagePath), {
            credentials: 'same-origin'
          });
          const data = await r.json();
          if (!r.ok) throw new Error((data && data.error) || '加载失败');
          renderBacklinks(data.backlinks || []);
          backlinksLoaded = true;
        } catch (e) {
          backlinksPanel.innerHTML =
            '<div class="backlinks-title">反向链接</div>' +
            '<div class="backlinks-error">加载失败：' + esc(e.message) + '</div>';
        }
      })();
    });
    }

    // 走到这里说明 rateBtn 存在，正常初始化 backlinks
    initBacklinks();
  }

  window.fw.pageActions.rating = { register: register };
})();

// ============================================================
// 子模块：标签管理
// ============================================================

(function() {
  'use strict';
  window.fw = window.fw || {};
  window.fw.pageActions = window.fw.pageActions || {};

  function register(ctx) {
    const fw = window.fw;
    const record = ctx.record;
    const pagePath = ctx.pagePath;
    const esc = ctx.esc;
    const closeAllBlocks = ctx.closeAllBlocks;

    const tagsBtn = document.getElementById('paTags');
    const tagsPanel = document.getElementById('paTagsPanel');
    if (!tagsBtn || !tagsPanel) return;

    let localTags = Array.isArray(record.tags) ? record.tags.slice() : [];

    function currentUser() {
      return fw.getCurrentUser && fw.getCurrentUser();
    }

    function canManage() {
      const cu = currentUser();
      if (!cu) return false;
      const isAuthor = record.authorId != null && record.authorId === cu.id;
      const isOwner = cu.is_owner === true;
      return isAuthor || isOwner;
    }

    function render() {
      const manageable = canManage();
      const tags = localTags;

      let html = '<div class="page-tags-header"><span>本页标签</span>';
      if (manageable) {
        html += '<button type="button" class="page-tags-add" id="paTagsAdd" title="添加标签">+</button>';
      }
      html += '</div>';

      if (!tags.length) {
        html += '<div class="page-tags-empty">暂无标签</div>';
      } else {
        html += '<div class="page-tags-list">';
        tags.forEach(function (t) {
          const href = '/search?tag=' + encodeURIComponent(t);
          html += '<span class="page-tag">' +
            '<a href="' + esc(href) + '" class="page-tag-link">' + esc(t) + '</a>';
          if (manageable) {
            html += '<button type="button" class="page-tag-remove" data-tag="' + esc(t) + '" title="移除">−</button>';
          }
          html += '</span>';
        });
        html += '</div>';
      }

      if (manageable) {
        html += '<div class="page-tags-add-row" id="paTagsAddRow" hidden>' +
          '<input type="text" id="paTagsInput" placeholder="输入标签，回车添加" autocomplete="off">' +
          '<button type="button" class="acc-btn primary" id="paTagsSubmit">添加</button>' +
          '<button type="button" class="acc-btn" id="paTagsCancel">取消</button>' +
          '<div class="auth-error" id="paTagsError"></div>' +
        '</div>';
      }

      tagsPanel.innerHTML = html;

      // 绑定事件
      const addBtn = document.getElementById('paTagsAdd');
      const addRow = document.getElementById('paTagsAddRow');
      const input = document.getElementById('paTagsInput');
      const submit = document.getElementById('paTagsSubmit');
      const cancel = document.getElementById('paTagsCancel');
      const errEl = document.getElementById('paTagsError');

      if (addBtn && addRow) {
        addBtn.addEventListener('click', function () {
          const willOpen = addRow.hidden;
          addRow.hidden = !willOpen;
          if (willOpen) input.focus();
        });
      }

      if (cancel && addRow) {
        cancel.addEventListener('click', function () {
          addRow.hidden = true;
          input.value = '';
          errEl.textContent = '';
        });
      }

      if (input) {
        input.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') {
            e.preventDefault();
            submit.click();
          }
        });
        input.addEventListener('input', function () {
          errEl.textContent = '';
        });
      }

      if (submit) {
        submit.addEventListener('click', function () {
          const t = input.value.trim();
          if (!t) { errEl.textContent = '请输入标签'; return; }
          if (t.length > 30) { errEl.textContent = '标签不能超过 30 个字'; return; }
          if (/[旧保留]/.test(t)) { errEl.textContent = '标签不能包含"旧"或"保留"'; return; }
          if (localTags.indexOf(t) !== -1) { errEl.textContent = '该标签已存在'; return; }
          if (localTags.length >= 20) { errEl.textContent = '标签数量已达上限'; return; }

          submit.disabled = true;
          submit.textContent = '提交中…';
          errEl.textContent = '';

          fetch('/api/set-tags', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath, addTags: [t] })
          })
          .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
          .then(function (res) {
            if (res.ok && res.data.success) {
              localTags = res.data.tags || localTags;
              input.value = '';
              const pending = res.data.pending || [];
              const isDraft = pagePath.indexOf('/drafts/') === 0;
              if (isDraft) {
                fw.ui.alert('已添加。\n\n草稿的标签不单独审核——提交审核时，标签会连同页面一起被审核员看到。', { type: 'info' });
              } else if (pending.length) {
                fw.ui.alert('标签「' + pending[0] + '」是新标签，已提交审核。\n\n管理员通过后生效。', { type: 'info' });
              }
              render();
              document.getElementById('paTagsAddRow').hidden = true;
            } else {
              errEl.textContent = (res.data && res.data.error) || '提交失败';
            }
          })
          .catch(function (e) { errEl.textContent = '网络错误：' + e.message; })
          .finally(function () {
            submit.disabled = false;
            submit.textContent = '添加';
          });
        });
      }

      const removeBtns = tagsPanel.querySelectorAll('.page-tag-remove');
      for (let i = 0; i < removeBtns.length; i++) {
        removeBtns[i].addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          const t = this.getAttribute('data-tag');
          if (!t) return;
          this.disabled = true;

          fetch('/api/set-tags', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath, removeTags: [t] })
          })
          .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
          .then(function (res) {
            if (res.ok && res.data.success) {
              localTags = res.data.tags || [];
              render();
            } else {
              fw.ui.alert('移除失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
              this.disabled = false;
            }
          })
          .catch(function (e) {
            fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          });
        });
      }
    }

    tagsBtn.addEventListener('click', function () {
      const willOpen = tagsPanel.hidden;
      closeAllBlocks('paTagsPanel');
      if (!willOpen) { tagsPanel.hidden = true; return; }
      tagsPanel.hidden = false;
      render();
    });
  }

  window.fw.pageActions.tags = { register: register };
})();


// ============================================================
// 子模块：重命名（标题 + 文件名）
// ============================================================

(function() {
  'use strict';
  window.fw = window.fw || {};
  window.fw.pageActions = window.fw.pageActions || {};

  function register(ctx) {
    const fw = window.fw;
    const record = ctx.record;
    const pagePath = ctx.pagePath;
    const esc = ctx.esc;
    const closeAllBlocks = ctx.closeAllBlocks;

    const renameBtn = document.getElementById('paRename');
    const renamePanel = document.getElementById('paRenamePanel');
    if (!renameBtn || !renamePanel) return;

    const oldPathOnly = pagePath.replace(/^\//, '');
    const oldPathNoExt = oldPathOnly.replace(/\.html?$/i, '');

    function canManage() {
      const cu = fw.getCurrentUser && fw.getCurrentUser();
      if (!cu) return false;
      const isAuthor = record.authorId != null && record.authorId === cu.id;
      const isOwner = cu.is_owner === true;
      return isAuthor || isOwner;
    }

    function render() {
      const manageable = canManage();
      const isDraftPath = pagePath.indexOf('/drafts/') === 0;

      if (!manageable) {
        renamePanel.innerHTML =
          '<div class="page-rename-header"><span>重命名</span></div>' +
          '<div class="page-rename-empty">只有原作者或站长可以重命名</div>';
        return;
      }

      // 草稿：只改标题（不改文件名 —— 路径变动会影响审核记录）
      if (isDraftPath) {
        renamePanel.innerHTML =
          '<div class="page-rename-header"><span>重命名标题</span></div>' +
          '<div class="page-rename-row">' +
            '<label class="page-rename-label">标题</label>' +
            '<input type="text" id="paRenameTitle" value="' + esc(record.title || '') + '" autocomplete="off">' +
          '</div>' +
          '<div class="page-rename-hint">草稿只支持改标题。文件名创建后不可改。</div>' +
          '<div class="auth-error" id="paRenameError"></div>' +
          '<div class="page-rename-actions">' +
            '<button type="button" class="acc-btn primary" id="paRenameSubmit">保存</button>' +
          '</div>';
      } else {
        renamePanel.innerHTML =
          '<div class="page-rename-header"><span>重命名</span></div>' +
          '<div class="page-rename-row">' +
            '<label class="page-rename-label">标题</label>' +
            '<input type="text" id="paRenameTitle" value="' + esc(record.title || '') + '" autocomplete="off">' +
          '</div>' +
          '<div class="page-rename-row">' +
            '<label class="page-rename-label">文件名</label>' +
            '<input type="text" id="paRenamePath" value="' + esc(oldPathNoExt) + '" autocomplete="off">' +
            '<span class="page-rename-suffix">.html</span>' +
          '</div>' +
          '<div class="page-rename-hint">只能包含小写字母、数字、连字符、点；不能以 trimmed- 或 old- 开头</div>' +
          '<div class="auth-error" id="paRenameError"></div>' +
          '<div class="page-rename-actions">' +
            '<button type="button" class="acc-btn primary" id="paRenameSubmit">保存</button>' +
          '</div>';
      }

      const titleInput = document.getElementById('paRenameTitle');
      const pathInput = document.getElementById('paRenamePath');
      const errEl = document.getElementById('paRenameError');
      const submitBtn = document.getElementById('paRenameSubmit');

      titleInput.addEventListener('input', function () { errEl.textContent = ''; });
      if (pathInput) {
        pathInput.addEventListener('input', function () { errEl.textContent = ''; });
      }

      submitBtn.addEventListener('click', async function () {
        const newTitle = titleInput.value.trim();
        const isDraftPath = pagePath.indexOf('/drafts/') === 0;

        // 草稿：只处理标题
        if (isDraftPath) {
          if (!newTitle) { errEl.textContent = '标题不能为空'; return; }
          if (newTitle === record.title) { errEl.textContent = '没有变化'; return; }

          submitBtn.disabled = true;
          submitBtn.textContent = '保存中…';
          errEl.textContent = '';

          try {
            const r = await fetch('/api/rename-draft', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: pagePath, title: newTitle })
            });
            const data = await r.json();

            if (r.ok && data.success) {
              await fw.ui.alert('已保存。', { type: 'success' });
              record.title = newTitle;
              render();
            } else {
              errEl.textContent = (data && data.error) || '保存失败';
            }
          } catch (e) {
            errEl.textContent = '网络错误：' + e.message;
          } finally {
            submitBtn.disabled = false;
            submitBtn.textContent = '保存';
          }
          return;
        }

        // 正式页面：现有逻辑
        const newPathNoExt = pathInput.value.trim().replace(/\.html?$/i, '');

        if (!newTitle) { errEl.textContent = '标题不能为空'; return; }
        if (!newPathNoExt) { errEl.textContent = '文件名不能为空'; return; }

        if (!/^[a-zA-Z0-9_\-\.]+$/.test(newPathNoExt)) {
          errEl.textContent = '文件名只能包含字母、数字、下划线、连字符和点';
          return;
        }
        if (/^(trimmed-|old-)/i.test(newPathNoExt)) {
          errEl.textContent = '文件名称不能以 trimmed- 或 old- 开头';
          return;
        }

        const newPath = newPathNoExt + '.html';
        const pathChanged = newPath !== oldPathOnly;
        const titleChanged = newTitle !== record.title;

        if (!pathChanged && !titleChanged) {
          errEl.textContent = '没有变化';
          return;
        }

        if (pathChanged) {
          const ok = await fw.ui.confirm(
            '文件名将从：\n  ' + oldPathOnly + '\n改为：\n  ' + newPathNoExt +
            '\n\n页面 URL 会改变。旧链接将失效。确定继续？',
            { title: '重命名', type: 'warn' }
          );
          if (!ok) return;
        }

        submitBtn.disabled = true;
        submitBtn.textContent = '保存中…';
        errEl.textContent = '';

        try {
          const payload = { path: pagePath };
          if (titleChanged) payload.newTitle = newTitle;
          if (pathChanged) payload.newPath = newPath;

          const r = await fetch('/api/rename-page', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const data = await r.json();

          if (r.ok && data.success) {
            if (pathChanged) {
              await fw.ui.alert(
                '重命名成功。\n\n页面已移至：/' + data.to + '\n\n即将跳转到新地址。',
                { type: 'success' }
              );
              // 【修复】确保不会出现双斜杠 //
              const targetPath = data.to.startsWith('/') ? data.to : '/' + data.to;
              location.href = targetPath;
              return;
            }
            await fw.ui.alert('已保存。', { type: 'success' });
            record.title = newTitle;
            render();
          } else {
            errEl.textContent = (data && data.error) || '保存失败';
          }
        } catch (e) {
          errEl.textContent = '网络错误：' + e.message;
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = '保存';
        }
      });
    }

    renameBtn.addEventListener('click', function () {
      const willOpen = renamePanel.hidden;
      closeAllBlocks('paRenamePanel');
      if (!willOpen) { renamePanel.hidden = true; return; }
      renamePanel.hidden = false;
      render();
    });
  }

  window.fw.pageActions.rename = { register: register };
})();