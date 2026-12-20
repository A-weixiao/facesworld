// 页面底部工具卡片
// 依赖 core.js / account.js
// 职责：路径识别、黑名单过滤、卡片容器渲染、迭代导航、编辑与管理员面板
// 子模块（author / source / rating / tags / rename / history）通过
// window.fw.pageActions 注册表各自挂载

(function M9_pageActions() {
  'use strict';

  // iframe 中不运行，避免嵌套预览时重复生成按钮
  if (window.self !== window.top) return;

  const esc = window.fw.esc;
  const escapeAttr = window.fw.escapeAttr;

  // ============================================================
  // 路径计算
  // ============================================================

  let pagePath = location.pathname;
  if (pagePath === '/' || pagePath === '') {
    pagePath = '/index.html';
  } else if (!/\.html?$/i.test(pagePath)) {
    pagePath = pagePath + '.html';
  }

  // 沙盒域名下 URL 采用简洁形态（/tutorial.html），实际文件位于
  // /sandbox/tutorial.html。此处把 API 请求路径映射回 D1 中的真实路径。
  // 草稿（/drafts/*）与已带 /sandbox/ 前缀的路径不再映射。
  const isSandboxHost = location.hostname.indexOf('sandbox.') === 0;
  const isDraftPath = /^\/drafts\//.test(pagePath);
  const isSandboxPrefixed = /^\/sandbox\//.test(pagePath);
  if (isSandboxHost && !isDraftPath && !isSandboxPrefixed) {
    pagePath = '/sandbox' + pagePath;
  }

  const isDraft = isDraftPath;

  // 板式展示页的正文由系统按板式生成，后端禁止改写 HTML；但样式可以改，
  // 编辑入口正是从这一页进去改 drafts/xxx.css 的。所以它照样出「编辑」卡片。
  //
  // 两种形态都算：未上线的 drafts/theme_xxx.html，与已上线的根目录
  // theme_xxx.html。后者能编辑，是因为点「编辑板式样式」会先建一份草稿
  // 副本、再跳到沙盒站的展示页副本上去改，不会动到线上那份 HTML。
  const isDraftThemePage = /^\/drafts\/theme_[a-z0-9-]+\.html$/i.test(pagePath);
  const isPublishedThemePage = /^\/theme_[a-z0-9-]+\.html?$/i.test(pagePath);
  const isThemePage = isDraftThemePage || isPublishedThemePage;
  const canEditBody = isDraft;
  const fetchUrl = isDraft
    ? '/api/draft/meta?path=' + encodeURIComponent(pagePath.replace(/^\//, ''))
    : '/api/page?path=' + encodeURIComponent(pagePath);

  // ============================================================
  // 黑名单
  // ============================================================
  //
  // 命中黑名单的路径不显示底部工具卡片与迭代导航。内容由站长维护。
  // 判断支持精确匹配与前缀匹配。
  const PAGE_ACTIONS_BLACKLIST = {
    // 站长自行填写。例：
    // '/forum.html': 1,
    // '/search.html': 1,
    // '/review.html': 1,
    // '/users/': 'prefix',
  };

  function isBlacklisted(p) {
    if (!p) return false;
    if (PAGE_ACTIONS_BLACKLIST[p] === 1) return true;
    for (const key in PAGE_ACTIONS_BLACKLIST) {
      if (PAGE_ACTIONS_BLACKLIST[key] === 'prefix' && p.indexOf(key) === 0) return true;
    }
    return false;
  }

  // ============================================================
  // 依赖 pages / drafts 记录的按钮
  // ============================================================
  //
  // 页面未收录到索引（record 为空）时，这些按钮统一禁用。其余按钮
  // （讨论、反向链接、展示源代码）不依赖索引记录，保留可用。
  const RECORD_DEPENDENT_BUTTONS = [
    'paRate',
    'paEdit',
    'paTags',
    'paRename',
    'paAuthor',
    'paHistory',
  ];

  // ============================================================
  // 迭代导航
  // ============================================================
  //
  // 命名约定：xxx-part1.html / xxx-part2.html。当前页面匹配该模式时，
  // 查询同组的所有页面，并在正文顶部与底部注入导航。

  function detectIteration() {
    const m = pagePath.match(/^(.*?)-part(\d+)\.html?$/i);
    if (!m) return null;

    const base = m[1];
    const num = parseInt(m[2], 10);
    if (!isFinite(num) || num < 1) return null;

    return { base: base, num: num };
  }

  const siblingCache = {};

  function findSiblings(base) {
    if (siblingCache[base]) return Promise.resolve(siblingCache[base]);

    const isDraftGroup = base.indexOf('/drafts/') === 0;
    const url = isDraftGroup ? '/api/draft' : '/api/page';

    return fetch(url, { credentials: 'same-origin' })
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .then(function (data) {
        let list = [];
        if (Array.isArray(data)) list = data;
        else if (data && Array.isArray(data.pages)) list = data.pages;
        else if (data && Array.isArray(data.drafts)) list = data.drafts;

        const safeBase = base.replace(/^\//, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp('^' + safeBase + '-part(\\d+)\\.html?$', 'i');

        const result = list
          .map(function (item) {
            const p = String(item.path || '').replace(/^\//, '');
            const match = p.match(re);
            if (!match) return null;
            return { num: parseInt(match[1], 10), path: item.path, title: item.title || item.path };
          })
          .filter(Boolean)
          .sort(function (a, b) {
            return a.num - b.num;
          });

        siblingCache[base] = result;
        return result;
      })
      .catch(function () {
        return null;
      });
  }

  function renderIterationNav(siblings, currentNum) {
    if (!siblings || siblings.length < 2) return;

    const items = siblings
      .map(function (s) {
        const isCurrent = s.num === currentNum;
        const href = s.path;
        if (isCurrent) {
          return '<span class="iteration-nav-item active">迭代 ' + s.num + '</span>';
        }
        return (
          '<a href="' + escapeAttr(href) + '" class="iteration-nav-item">迭代 ' + s.num + '</a>'
        );
      })
      .join('');

    const nav = '<nav class="iteration-nav" aria-label="迭代导航">' + items + '</nav>';

    const container = document.querySelector('.page-container');
    if (container) {
      const region = container.querySelector('.region-content');
      if (region) {
        region.insertAdjacentHTML('afterbegin', nav);
      } else {
        container.insertAdjacentHTML('afterbegin', nav);
      }

      const footerNav =
        '<nav class="iteration-nav iteration-nav-bottom" aria-label="迭代导航">' + items + '</nav>';
      if (region) {
        region.insertAdjacentHTML('beforeend', footerNav);
      } else {
        container.insertAdjacentHTML('beforeend', footerNav);
      }
    }
  }

  // ============================================================
  // 主流程
  // ============================================================

  if (isBlacklisted(pagePath)) return;

  const iterInfo = detectIteration();
  if (iterInfo) {
    findSiblings(iterInfo.base).then(function (siblings) {
      renderIterationNav(siblings, iterInfo.num);
    });
  }

  // 首屏闸门：等工具卡片（含依赖记录禁用状态）真正插入 DOM 后再放行，
  // 避免先渲染出整排可用按钮、稍后部分按钮变灰造成观感跳动。
  const actionsTask = fetch(fetchUrl)
    .then(function (r) {
      return r.json();
    })
    .then(function (resp) {
      // API 返回 4xx 时视为该路径不适合显示工具卡片，静默退出。
      // 覆盖 /users/*、/forum 等被 path 正则拒绝的路径。
      if (resp && resp.error) return;

      const record = isDraft ? resp && resp.record : resp && resp.page;
      const recordIsEmpty = !record;

      // 页面未收录时以空壳记录兜底，避免后续代码访问 undefined 字段。
      // _isEmpty 字段标记该状态，主入口据此禁用依赖记录的操作按钮。
      const safeRecord = record || {
        path: pagePath,
        title: '',
        tags: [],
        author: '',
        authorId: null,
        coAuthors: [],
        moveVotes: [],
        moveVoteTarget: null,
        allowMoveByAdmin: false,
        lastMovedAt: 0,
        _isEmpty: true,
      };

      const container = document.querySelector('.page-container');
      if (!container) return;

      // 沙盒站页面的讨论链接需指向主站。主站域名由 fw.getDomain('')
      // 提供，不再硬编码。
      const mainHost = window.fw.getDomain('');
      // 确保传给评论区的路径带有 .html 后缀，防止评论页校验失败
      let forumPath = pagePath;
      if (forumPath && !/\.[a-z0-9]+$/i.test(forumPath)) {
        forumPath += '.html';
      }
      const forumUrl =
        (isSandboxHost && pagePath.indexOf('/drafts/') !== 0 ? mainHost : '') +
        '/forum?path=' +
        encodeURIComponent(forumPath);
      const draftHide = isDraft ? ' hidden' : '';

      const cardsHtml = `
        <div class="page-action-cards${isDraft ? ' draft-mode' : ''}">
          ${isDraft ? '' : '<button type="button" class="page-action-card" id="paRate">评分</button>'}
          <button type="button" class="page-action-card" id="paEdit"${draftHide}>编辑</button>
          <button type="button" class="page-action-card" id="paTags">标签</button>
          <button type="button" class="page-action-card" id="paRename">重命名</button>
          <button type="button" class="page-action-card" id="paAuthor">作者</button>
          ${/^\/drafts\/.+?_edit_[a-z0-9]+\.html?$/i.test(pagePath) ? '' : `<a href="${esc(forumUrl)}" class="page-action-card">讨论</a>`}
          <button type="button" class="page-action-card" id="paBacklinks"${draftHide}>反向链接</button>
          <button type="button" class="page-action-card" id="paHistory"${draftHide}>历史版本</button>
          <button type="button" class="page-action-card" id="paSource"${draftHide}>源代码</button>
          ${canEditBody ? '<button type="button" class="page-action-card" id="paEditSource">编辑</button>' : ''}
        </div>`;

      const html =
        cardsHtml +
        `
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
          <button type="button" class="page-edit-action" id="paEditInSandbox">${isPublishedThemePage ? '编辑板式样式' : '在沙盒站内编辑'}</button>
          ${
            // 板式展示页的正文由系统生成，桌面编辑器改的正是这份 HTML；
            // 作者要改的是 CSS，这个入口放出来只会让人误改。
            isThemePage
              ? ''
              : `<a href="/editor.html?path=${encodeURIComponent(pagePath)}" class="page-edit-action" id="paEditInApp">在桌面编辑器中打开</a>`
          }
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
        <div class="page-editor-block" id="paEditorBlock" hidden>
          <div class="page-editor-header">
            <span class="page-editor-title">编辑</span>
            <span class="page-editor-status" id="paEditorStatus"></span>
            <div class="page-editor-actions">
              <button type="button" class="page-editor-btn" id="paEditorReset">还原</button>
              <button type="button" class="page-editor-btn primary" id="paEditorSave">保存</button>
              <button type="button" class="page-editor-close" id="paEditorClose">✕</button>
            </div>
          </div>
          <div class="page-editor-hint">
            ${
              isThemePage
                ? '板式的样式本体就在这里。正文与骨架由系统生成、不可改动。保存后如需发布，记得去草稿列表提交审核。'
                : '只编辑标记之间的内容，页头页脚与骨架不会被改动。保存后如需发布，记得去草稿列表提交审核。'
            }
          </div>
          <div class="page-editor-host" id="paEditorHost"></div>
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

      // 其他脚本可注册额外的编辑操作按钮。当前无调用方，保留扩展点。
      (function injectExtraEditActions() {
        const extra = window.fw.pageExtraEditActions;
        if (!Array.isArray(extra) || !extra.length) return;
        const panel = document.getElementById('paEditPanel');
        if (!panel) return;

        const dangerBtn = panel.querySelector('.page-edit-action.danger');
        const insertBefore = dangerBtn || null;

        extra.forEach(function (action) {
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
        [
          'paEditPanel',
          'paAdminPanel',
          'paAuthorBlock',
          'paSourceBlock',
          'paEditorBlock',
          'paRatePanel',
          'paBacklinksPanel',
          'paHistoryPanel',
          'paTagsPanel',
          'paRenamePanel',
        ].forEach(function (id) {
          if (id === exceptId) return;
          const el = document.getElementById(id);
          if (el) el.hidden = true;
        });
      }

      // record 为空时禁用依赖记录的按钮。disabled 的 button 不触发
      // click，因此子模块绑定的事件监听器不会被调用。
      if (recordIsEmpty) {
        RECORD_DEPENDENT_BUTTONS.forEach(function (id) {
          const btn = document.getElementById(id);
          if (btn) {
            btn.disabled = true;
            btn.title = '该页面尚未收录到索引';
          }
        });
      }

      const ctx = {
        container: container,
        record: safeRecord,
        pagePath: pagePath,
        esc: esc,
        escapeAttr: escapeAttr,
        closeAllBlocks: closeAllBlocks,
      };

      // 派发到各子模块。单个子模块失败不影响其余模块。
      if (window.fw.pageActions) {
        const modules = ['author', 'source', 'editor', 'rating', 'tags', 'rename', 'history'];
        modules.forEach((m) => {
          if (window.fw.pageActions[m] && window.fw.pageActions[m].register) {
            try {
              window.fw.pageActions[m].register(ctx);
            } catch (e) {
              console.error('[page-actions] 模块 ' + m + ' 初始化失败:', e);
            }
          }
        });
      }

      // ============================================================
      // 编辑面板
      // ============================================================

      const editBtn = document.getElementById('paEdit');
      const editPanel = document.getElementById('paEditPanel');

      editBtn.addEventListener('click', async function () {
        const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) {
          if (window.fw.openAuth) window.fw.openAuth('login');
          return;
        }
        const isAuthor = safeRecord.authorId != null && safeRecord.authorId === cu.id;
        const isOwner = cu.is_owner === true;
        if (!isAuthor && !isOwner) {
          await window.fw.ui.alert('只有页面作者本人或站长可以编辑此页面。', { type: 'warn' });
          return;
        }
        const willOpen = editPanel.hidden;
        closeAllBlocks('paEditPanel');
        editPanel.hidden = !willOpen;
      });

      // 在沙盒站内编辑：调用 edit-copy 接口创建草稿副本
      const editInSandboxBtn = document.getElementById('paEditInSandbox');
      if (editInSandboxBtn) {
        editInSandboxBtn.addEventListener('click', async function () {
          editInSandboxBtn.disabled = true;
          const oldText = editInSandboxBtn.textContent;
          editInSandboxBtn.textContent = '创建副本中…';

          try {
            const r = await fetch('/api/page/edit-copy', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: pagePath }),
            });
            const data = await r.json();

            if (r.ok && data.success) {
              // 板式副本建好后直接进那份展示页副本：作者要在那里看到
              // 自己改的样式生效，而不是先去草稿列表里翻一条。
              if (data.theme && data.draftPath) {
                await window.fw.ui.alert(
                  '板式编辑副本已创建。\n\n即将打开沙盒站的板式展示页，点「编辑」改的是这份板式的样式。\n\n改完保存，效果刷新即可看到；满意后去草稿列表提交审核。',
                  { type: 'success' },
                );
                location.href =
                  window.fw.getDomain('sandbox') + '/' + data.draftPath.replace(/^\//, '');
                return;
              }

              await window.fw.ui.alert(
                '副本已创建。\n\n即将跳转到沙盒站——副本会出现在草稿列表中。\n\n编辑完成后点"提交审核"即可发布。',
                { type: 'success' },
              );
              location.href = '/sandbox';
              return;
            }

            // 维护期的只读态：后端给 403 + readonly。这不是"出错"，是
            // 主站此刻不接受写入 —— 直接说"失败"会让人以为是 bug，反复重试。
            if (data && data.readonly) {
              await window.fw.ui.alert(
                '主站现在只读，暂不能新建副本。\n\n' +
                  '审核台还在整改，这期间提交的内容没人能审，所以主站暂时不接受修改。' +
                  '等审核台开放后，再回来点「编辑板式样式」。',
                { type: 'info' },
              );
              editInSandboxBtn.disabled = false;
              editInSandboxBtn.textContent = oldText;
              return;
            }

            await window.fw.ui.alert('创建副本失败：' + ((data && data.error) || '未知错误'), {
              type: 'error',
            });
          } catch (e) {
            await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          }

          editInSandboxBtn.disabled = false;
          editInSandboxBtn.textContent = oldText;
        });
      }

      // 归档：将页面移至旧页面
      const authorArchiveBtn = document.getElementById('paAuthorArchive');
      authorArchiveBtn.addEventListener('click', async function () {
        const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) {
          if (window.fw.openAuth) window.fw.openAuth('login');
          return;
        }
        const isAuthor = safeRecord.authorId != null && safeRecord.authorId === cu.id;
        const isOwner = cu.is_owner === true;
        if (!isAuthor && !isOwner) {
          await window.fw.ui.alert('只有页面作者本人或站长可以操作。', { type: 'warn' });
          return;
        }

        if (
          !(await window.fw.ui.confirm('页面：' + pagePath + '\n\n确定继续？', {
            title: '移至旧页面',
            type: 'warn',
          }))
        )
          return;

        authorArchiveBtn.disabled = true;
        const oldText = authorArchiveBtn.textContent;
        authorArchiveBtn.textContent = '处理中…';

        try {
          const r = await fetch('/api/page/move', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath, target: 'old' }),
          });
          const data = await r.json();

          if (r.ok && data.success) {
            if (data.namesSynced === false) {
              await window.fw.ui.alert(
                '页面已移动，但名称索引同步失败：' +
                  (data.namesSyncError || '未知错误') +
                  '\n\n请到 GitHub 手动检查 list-names.json。\n\n（本次不会自动跳转，处理完请手动返回）',
                { type: 'warn' },
              );
            } else {
              await window.fw.ui.alert('已移至旧页面：' + data.to + '\n\n2 秒后返回主页。', {
                type: 'success',
              });
              setTimeout(function () {
                location.href = '/';
              }, 2000);
              return;
            }
          } else {
            await window.fw.ui.alert('失败：' + ((data && data.error) || '未知错误'), {
              type: 'error',
            });
          }
        } catch (e) {
          await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }

        authorArchiveBtn.disabled = false;
        authorArchiveBtn.textContent = oldText;
      });

      // ============================================================
      // 管理员面板
      // ============================================================

      const adminOptionsBtn = document.getElementById('paAdminOptions');
      const adminPanel = document.getElementById('paAdminPanel');

      function refreshAdminPanel() {
        const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) return;

        const isOwner = cu.is_owner === true;
        const isAdmin = cu.is_admin === true;
        const isAuthor = safeRecord.authorId != null && safeRecord.authorId === cu.id;

        document.getElementById('paMoveToTrimmed').hidden = !(isOwner || isAdmin);
        document.getElementById('paMoveToOld').hidden = !(isOwner || isAdmin);
        document.getElementById('paDeleteForever').hidden = !isOwner;

        const allowMoveBtn = document.getElementById('paAllowMove');
        if (isOwner && isAuthor && !safeRecord.allowMoveByAdmin) {
          allowMoveBtn.hidden = false;
        } else {
          allowMoveBtn.hidden = true;
        }
      }

      adminOptionsBtn.addEventListener('click', async function () {
        const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) {
          if (window.fw.openAuth) window.fw.openAuth('login');
          return;
        }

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

        if (
          !(await window.fw.ui.confirm('页面：' + pagePath + '\n\n' + note + '\n\n确定继续？', {
            title: '移至' + label,
            type: 'warn',
          }))
        )
          return;

        try {
          const r = await fetch('/api/page/move', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath, target: target }),
          });
          const data = await r.json();

          if (r.ok && data.success) {
            if (data.namesSynced === false) {
              await window.fw.ui.alert(
                '页面已移动，但名称索引同步失败：' +
                  (data.namesSyncError || '未知错误') +
                  '\n\n请到 GitHub 手动检查 list-names.json。\n\n（本次不会自动跳转，处理完请手动返回）',
                { type: 'warn' },
              );
            } else {
              await window.fw.ui.alert('已移至' + label + '：' + data.to + '\n\n2 秒后返回主页。', {
                type: 'success',
              });
              setTimeout(function () {
                location.href = '/';
              }, 2000);
            }
          } else if (r.ok && data.voted) {
            await window.fw.ui.alert(
              data.message + '\n\n当前同意：' + data.currentVotes.join('、'),
              { type: 'info' },
            );
          } else {
            await window.fw.ui.alert('失败：' + ((data && data.error) || '未知错误'), {
              type: 'error',
            });
          }
        } catch (e) {
          await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }
      }

      document.getElementById('paMoveToTrimmed').addEventListener('click', function () {
        doMove('trimmed');
      });
      document.getElementById('paMoveToOld').addEventListener('click', function () {
        doMove('old');
      });

      document.getElementById('paDeleteForever').addEventListener('click', async function () {
        if (
          !(await window.fw.ui.confirm(
            '页面：' +
              pagePath +
              '\n\n此操作不可撤销，HTML 文件和 pages.json 记录都会被永久删除。\n\n确定继续？',
            { title: '删除页面', type: 'danger' },
          ))
        )
          return;

        if (
          !(await window.fw.ui.confirm('真的要删除这个页面吗？', {
            title: '最终确认',
            type: 'danger',
          }))
        )
          return;

        const btn = this;
        btn.disabled = true;
        btn.textContent = '删除中…';

        try {
          const r = await fetch('/api/page/delete', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath }),
          });
          const data = await r.json();

          if (r.ok && data.success) {
            await window.fw.ui.alert('页面已删除。\n\n2 秒后返回主页。', { type: 'success' });
            setTimeout(function () {
              location.href = '/';
            }, 2000);
            return;
          }

          await window.fw.ui.alert('删除失败：' + ((data && data.error) || '未知错误'), {
            type: 'error',
          });
        } catch (e) {
          await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }

        btn.disabled = false;
        btn.textContent = '删除页面';
      });

      document.getElementById('paAllowMove').addEventListener('click', async function () {
        if (
          !(await window.fw.ui.confirm('授权后管理员凑够 2 票即可移动。', {
            title: '允许管理员移动',
            type: 'warn',
          }))
        )
          return;

        const btn = this;
        btn.disabled = true;
        btn.textContent = '授权中…';

        try {
          const r = await fetch('/api/page/owner-allow-move', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath }),
          });
          const data = await r.json();

          if (r.ok) {
            await window.fw.ui.alert('已授权。管理员现在可以移动此页面。', { type: 'success' });
            safeRecord.allowMoveByAdmin = true;
            refreshAdminPanel();
            return;
          }

          await window.fw.ui.alert('失败：' + ((data && data.error) || '未知错误'), {
            type: 'error',
          });
        } catch (e) {
          await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }

        btn.disabled = false;
        btn.textContent = '允许移动';
      });
    })
    .catch(function (e) {
      // 这条 catch 兜住整条链：拿页面记录失败时（断网、接口 5xx、JSON 坏掉），
      // 下面所有 .then 都不会执行，于是工具卡片区**一张卡片都不渲染**。
      //
      // 实测过：把 /api/page 断掉，页面上既没有卡片也没有任何提示，
      // 用户只知道"这里本来有别的东西"消失了。所以至少要留一句说明，
      // 并把它做成可点击重试，而不是让区块凭空不见。
      console.error('[initPageActions] 失败:', e);

      const host = document.querySelector('.page-container');
      if (!host) return;
      // 已经有卡片说明失败发生在后续交互里，别覆盖正常内容
      if (host.querySelector('.page-action-cards')) return;

      const box = document.createElement('div');
      box.className = 'page-actions-error';
      box.innerHTML =
        '<span>工具卡片加载失败</span>' +
        '<button type="button" class="acc-btn" id="paRetry">重试</button>';

      const btn = box.querySelector('#paRetry');
      btn.addEventListener('click', function () {
        box.remove();
        // 重新走一遍初始化；本文件是 IIFE，最省事的方式就是重载页面
        location.reload();
      });

      const anchor = host.querySelector('.region-content') || host;
      anchor.appendChild(box);
    });
  if (typeof window.fw.bootTask === 'function') {
    window.fw.bootTask(actionsTask);
  }
})();
