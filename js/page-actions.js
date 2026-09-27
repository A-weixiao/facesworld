// 页面底部工具卡片：编辑 / 讨论 / 评分 / 反向链接 / 作者 / 展示源代码
// 依赖：fw.esc / escapeAttr / renderUserContent / ui（core.js）
//       fw.getCurrentUser / openAuth / rolesReady / rolesLoaded
//       / authorIsAlive / renderAvatar / displayName（account.js）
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

  function normalizePath(p) {
    return String(p || '')
      .replace(/^\//, '')
      .replace(/\.html?$/i, '');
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

      // 讨论跳转到独立论坛页，带 path 参数
      const forumUrl = '/forum#path=' + encodeURIComponent(pagePath);

      // 统一生成同一套卡片；草稿模式用 hidden 隐藏不需要的
      const draftHide = isDraft ? ' hidden' : '';

      const cardsHtml =
        '<div class="page-action-cards' + (isDraft ? ' draft-mode' : '') + '">' +
          '<button type="button" class="page-action-card" id="paRate">评分</button>' +
          '<button type="button" class="page-action-card" id="paEdit"' + draftHide + '>编辑</button>' +
          '<button type="button" class="page-action-card" id="paAuthor">作者</button>' +
          '<a href="' + esc(forumUrl) + '" class="page-action-card"' + draftHide + '>讨论</a>' +
          '<button type="button" class="page-action-card" id="paBacklinks"' + draftHide + '>反向链接</button>' +
          '<button type="button" class="page-action-card" id="paSource"' + draftHide + '>展示源代码</button>' +
          (isDraft ? '<button type="button" class="page-action-card" id="paSourceEdit">编辑源代码</button>' : '') +
        '</div>';

      const html = cardsHtml +
        '<div class="page-rate-panel" id="paRatePanel" hidden>' +
          '<div class="rate-row">' +
            '<div class="rate-score" id="paRateScore">…</div>' +
            '<button type="button" class="rate-btn" id="paRateUp" title="+1">+</button>' +
            '<button type="button" class="rate-btn" id="paRateDown" title="-1">−</button>' +
            '<button type="button" class="rate-btn" id="paRateNone" title="取消评分">✕</button>' +
          '</div>' +
          '<div class="rate-raters-toggle" id="paRateRatersToggle">+ 为此页评分的人（0）</div>' +
          '<div class="rate-raters" id="paRateRaters" hidden></div>' +
        '</div>' +
        '<div class="page-backlinks-panel" id="paBacklinksPanel" hidden></div>' +
        '<div class="page-edit-panel" id="paEditPanel" hidden>' +
          '<button type="button" class="page-edit-action" id="paEditInSandbox">在沙盒站内编辑</button>' +
          '<button type="button" class="page-edit-action" id="paAdminOptions">管理员选项</button>' +
          '<button type="button" class="page-edit-action danger" id="paAuthorArchive">移至旧页面</button>' +
        '</div>' +
        '<div class="page-admin-panel" id="paAdminPanel" hidden>' +
          '<button type="button" class="page-admin-action" id="paMoveToTrimmed">移至保留页面</button>' +
          '<button type="button" class="page-admin-action" id="paMoveToOld">移至旧页面</button>' +
          '<button type="button" class="page-admin-action" id="paAllowMove">允许移动</button>' +
          '<button type="button" class="page-admin-action danger" id="paDeleteForever">删除页面</button>' +
        '</div>' +
        '<div class="page-author-block" id="paAuthorBlock" hidden></div>' +
        '<div class="page-source-block" id="paSourceBlock" hidden>' +
          '<div class="page-source-header">' +
            '<span>页面源代码</span>' +
            '<div class="page-source-actions">' +
              '<button type="button" class="page-source-copy" id="paSourceCopy">复制</button>' +
              '<button type="button" class="page-source-close" id="paSourceClose">✕</button>' +
            '</div>' +
          '</div>' +
          '<pre class="page-source-pre" id="paSourcePre">正在加载…</pre>' +
        '</div>' +
        '<div class="auth-modal" id="paCoauthorModal" hidden>' +
          '<div class="auth-box">' +
            '<h3>添加共同创作者</h3>' +
            '<div class="auth-row">' +
              '<input type="text" id="paCoauthorInput" placeholder="用户名 或 用户 ID" autocomplete="off">' +
            '</div>' +
            '<div class="auth-row">' +
              '<input type="text" id="paCoauthorLabel" placeholder="自定义标签（2-5 字）" autocomplete="off" maxlength="10">' +
            '</div>' +
            '<div class="auth-error" id="paCoauthorError"></div>' +
            '<div class="auth-actions">' +
              '<button type="button" class="acc-btn" id="paCoauthorCancel">取消</button>' +
              '<button type="button" class="acc-btn primary" id="paCoauthorSubmit">添加</button>' +
            '</div>' +
          '</div>' +
        '</div>';

      container.insertAdjacentHTML('beforeend', html);

      // 注入页面自定义的编辑面板按钮
      // 页面通过 window.fw.pageExtraEditActions = [{ id, label, danger? }] 声明
      (function injectExtraEditActions() {
        const extra = window.fw.pageExtraEditActions;
        if (!Array.isArray(extra) || !extra.length) return;
        const panel = document.getElementById('paEditPanel');
        if (!panel) return;

        // 插到第一个 .danger 按钮（"移至旧页面"）之前；没有就 append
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

          const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
          const isAuthor = cu && record.authorId != null && record.authorId === cu.id;

          const rolesLoadFailed = window.fw.rolesLoadFailed === true;

          const entries = authors.map(function(a) {
            let isDeleted = false;
            // external 贡献者不判存活——他们本来就不在 users 表里
            if (!a.external && !rolesLoadFailed && window.fw.rolesLoaded) {
              let isAlive;
              if (a.primary) {
                isAlive = window.fw.authorIsAlive({
                  authorId: record.authorId,
                  author: a.name
                });
              } else if (a.id != null) {
                const rr = window.fw.roles || { activeUserIds: [] };
                isAlive = rr.activeUserIds.indexOf(a.id) !== -1;
              } else {
                const rr2 = window.fw.roles || { activeUsernames: [] };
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
            headerRight =
              '<button type="button" class="page-author-remove-toggle' +
                (removeMode ? ' active' : '') + '" id="paRemoveToggle">' +
                (removeMode ? '完成' : '删除共同创作者') +
              '</button>';
          }

          let html =
            '<div class="page-author-header">' +
              '<span>本页作者</span>' +
              headerRight +
            '</div>' +
            '<div class="page-author-list' + (removeMode ? ' remove-mode' : '') + '">';

          entries.forEach(function(a) {
            // 实时用户名：优先从 id 查，回退快照
            const liveName = (typeof window.fw.liveUsername === 'function')
              ? window.fw.liveUsername(a.id, a.name)
              : a.name;

            const nameHtml = a.isDeleted ? 'de-registered' : esc(liveName);

            // external 有头像 URL → 直接 <img>
            let avatarHtml;
            if (a.external && a.extAvatar) {
              avatarHtml = '<img class="page-author-avatar" src="' +
                esc(a.extAvatar) + '" alt="">';
            } else if (typeof window.fw.renderAvatar === 'function') {
              avatarHtml = window.fw.renderAvatar(
                liveName, 'page-author-avatar', a.isDeleted, a.id
              );
            } else {
              avatarHtml = '<div class="page-author-avatar">' +
                esc((liveName || '?').charAt(0).toUpperCase()) +
              '</div>';
            }

            const innerContent =
              avatarHtml +
              '<span class="page-author-name' + (a.isDeleted ? ' deleted-user' : '') + '">' +
                nameHtml +
              '</span>' +
              '<span class="page-author-badge ' + (a.primary ? 'primary' : 'co') + '">' +
                esc(a.primary ? '原作者' : (a.label || '共同创作者')) +
              '</span>';

            if (a.isDeleted) {
              // 已注销：不可点击，避免指向可能存在的同名新用户
              html += '<span class="page-author-item is-deleted" title="作者已注销">' +
                '<span class="page-author-inner">' + innerContent + '</span>' +
              '</span>';
            } else if (a.external) {
              const extLinkCount = Array.isArray(a.extLinks) ? a.extLinks.length : 0;

              html += '<span class="page-author-item is-external' +
                (extLinkCount > 0 ? ' is-clickable' : '') + '"' +
                (extLinkCount === 0 ? ' title="未注册贡献者"' : '') + '>';

              if (extLinkCount === 1) {
                html += '<a class="page-author-inner" ' +
                  'href="' + escapeAttr(a.extLinks[0].url) + '" ' +
                  'target="_blank" rel="noopener noreferrer" ' +
                  'title="前往 ' + escapeAttr(a.extLinks[0].platform) + '">' +
                  innerContent +
                '</a>';
              } else if (extLinkCount > 1) {
                html += '<button type="button" ' +
                  'class="page-author-inner page-author-inner-btn" ' +
                  'data-ext-name="' + esc(a.name) + '" ' +
                  'title="查看 TA 的主页">' +
                  innerContent +
                '</button>';
              } else {
                html += '<span class="page-author-inner">' +
                  innerContent +
                '</span>';
              }

              if (!a.primary) {
                html += '<button type="button" class="page-author-remove" ' +
                  'data-name="' + esc(a.name) + '" ' +
                  'data-external="1" ' +
                  'title="移除">−</button>';
              }
              html += '</span>';
            } else {
              html += '<span class="page-author-item">' +
                '<a class="page-author-inner" href="/users/' +
                  encodeURIComponent(liveName) + '">' +
                  innerContent +
                '</a>';
              if (!a.primary) {
                html += '<button type="button" class="page-author-remove"' +
                  ' data-name="' + esc(a.name) + '"' +
                  (a.id != null ? ' data-id="' + a.id + '"' : '') +
                  ' title="移除共同创作者">−</button>';
              }
              html += '</span>';
            }
          });

          // + 添加按钮放最后（删除模式下隐藏）
          if (canManage) {
            html += '<button type="button" class="page-author-add" id="paAddCoauthor"' +
              (removeMode ? ' hidden' : '') +
              ' title="添加共同创作者">+</button>';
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

          // 移除共同创作者：直接执行，不弹窗
          function removeCoauthor(name, uid, btn, isExternal) {
            if (!name) return;
            btn.disabled = true;
            const oldText = btn.textContent;
            btn.textContent = '…';

            // external 贡献者不在 users 表里，只做前端本地移除
            if (isExternal) {
              record.coAuthors = (record.coAuthors || []).filter(function(ca) {
                const n = typeof ca === 'string' ? ca : (ca && ca.name);
                return n !== name;
              });
              renderAuthorBlock();
              return;
            }

            fetch('/api/remove-coauthor', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: pagePath, name: name, userId: uid })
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

      // 外链弹窗（仅多链接时使用）
      function openExternalModal(entry) {
        const old = document.getElementById('paExternalModal');
        if (old) old.parentNode.removeChild(old);

        let avatarHtml;
        if (entry.extAvatar) {
          avatarHtml = '<img class="ext-avatar" src="' + esc(entry.extAvatar) + '" alt="">';
        } else {
          const initial = (entry.name || '?').charAt(0).toUpperCase();
          avatarHtml = '<div class="ext-avatar ext-avatar-placeholder">' +
            esc(initial) + '</div>';
        }

        const linksHtml = entry.extLinks.map(function(lk) {
          return '<a class="ext-link" href="' + escapeAttr(lk.url) + '" ' +
            'target="_blank" rel="noopener noreferrer">' +
            esc(lk.platform) +
            '<span class="ext-link-arrow">↗</span>' +
          '</a>';
        }).join('');

        const overlay = document.createElement('div');
        overlay.className = 'ext-modal';
        overlay.id = 'paExternalModal';
        overlay.innerHTML =
          '<div class="ext-box">' +
            avatarHtml +
            '<div class="ext-name">' + esc(entry.name) + '</div>' +
            '<div class="ext-label">' + esc(entry.label || '贡献者') + '</div>' +
            '<div class="ext-links">' + linksHtml + '</div>' +
            '<button type="button" class="ext-close" id="paExtClose">关闭</button>' +
          '</div>';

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

        if (window.fw.rolesReady && !window.fw.rolesLoaded) {
          window.fw.rolesReady.then(function() {
            if (!authorBlock.hidden) renderAuthorBlock();
          }).catch(function(e) { console.error('[fw] pages.json 加载失败:', e); });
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

        // 纯数字 → 当作 id；否则当用户名
        let payload;
        if (/^\d+$/.test(input)) {
          payload = { path: pagePath, userId: parseInt(input, 10), label: label };
        } else {
          payload = { path: pagePath, username: input, label: label };
        }

        coauthorSubmit.disabled = true;
        coauthorSubmit.textContent = '添加中…';
        coauthorError.textContent = '';

        fetch('/api/add-coauthor', {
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
            // 本地更新，避免整页刷新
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
          await fw.ui.alert('只有页面作者本人或站长可以编辑此页面。', { type: 'warn' });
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

          fetch('/api/edit-copy', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath })
          })
          .then(function(r) {
            return r.json().then(function(d) { return { ok: r.ok, data: d }; });
          })
          .then(async function(res) {
            if (res.ok && res.data.success) {
              const draftPath = res.data.draftPath;
              await fw.ui.alert(
                '副本已创建。\n\n' +
                '即将跳转到沙盒站——副本会出现在草稿列表中。\n\n' +
                '编辑完成后点"提交审核"即可发布。',
                { type: 'success' }
              );
              location.href = '/sandbox.html';
            } else {
              await fw.ui.alert(
                '创建副本失败：' + ((res.data && res.data.error) || '未知错误'),
                { type: 'error' }
              );
              editInSandboxBtn.disabled = false;
              editInSandboxBtn.textContent = oldText;
            }
          })
          .catch(async function(e) {
            await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
            editInSandboxBtn.disabled = false;
            editInSandboxBtn.textContent = oldText;
          });
        });
      }

      const authorArchiveBtn = document.getElementById('paAuthorArchive');

      authorArchiveBtn.addEventListener('click', async function() {
        const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) { if (window.fw.openAuth) window.fw.openAuth('login'); return; }
        const isAuthor = record.authorId != null && record.authorId === cu.id;
        const isOwner = cu.is_owner === true;
        if (!isAuthor && !isOwner) {
          await fw.ui.alert('只有页面作者本人或站长可以操作。', { type: 'warn' });
          return;
        }

        if (!await fw.ui.confirm(
          '页面：' + pagePath + '\n\n确定继续？',
          { title: '移至旧页面', type: 'warn' }
        )) return;

        authorArchiveBtn.disabled = true;
        const oldText = authorArchiveBtn.textContent;
        authorArchiveBtn.textContent = '处理中…';

        fetch('/api/move-page', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: pagePath, target: 'old' })
        })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(async function(res) {
          if (res.ok && res.data.success) {
            if (res.data.namesSynced === false) {
              await fw.ui.alert(
                '页面已移动，但名称索引同步失败：' + (res.data.namesSyncError || '未知错误') +
                '\n\n请到 GitHub 手动检查 list-names.json。\n\n' +
                '（本次不会自动跳转，处理完请手动返回）',
                { type: 'warn' }
              );
            } else {
              await fw.ui.alert(
                '已移至旧页面：' + res.data.to + '\n\n2 秒后返回主页。',
                { type: 'success' }
              );
              setTimeout(function() { location.href = '/'; }, 2000);
            }
          } else {
            await fw.ui.alert('失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
            authorArchiveBtn.disabled = false;
            authorArchiveBtn.textContent = oldText;
          }
        })
        .catch(async function(e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          authorArchiveBtn.disabled = false;
          authorArchiveBtn.textContent = oldText;
        });
      });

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
          await fw.ui.alert('只有管理员或站长可以使用管理员选项。', { type: 'warn' });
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

        if (!await fw.ui.confirm(
          '页面：' + pagePath + '\n\n' + note + '\n\n确定继续？',
          { title: '移至' + label, type: 'warn' }
        )) return;

        fetch('/api/move-page', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: pagePath, target: target })
        })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(async function(res) {
          if (res.ok && res.data.success) {
            if (res.data.namesSynced === false) {
              await fw.ui.alert(
                '页面已移动，但名称索引同步失败：' + (res.data.namesSyncError || '未知错误') +
                '\n\n请到 GitHub 手动检查 list-names.json。\n\n' +
                '（本次不会自动跳转，处理完请手动返回）',
                { type: 'warn' }
              );
            } else {
              await fw.ui.alert(
                '已移至' + label + '：' + res.data.to + '\n\n2 秒后返回主页。',
                { type: 'success' }
              );
              setTimeout(function() { location.href = '/'; }, 2000);
            }
          } else if (res.ok && res.data.voted) {
            await fw.ui.alert(
              res.data.message + '\n\n当前同意：' + res.data.currentVotes.join('、'),
              { type: 'info' }
            );
          } else {
            await fw.ui.alert('失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
          }
        })
        .catch(async function(e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        });
      }

      document.getElementById('paMoveToTrimmed').addEventListener('click', function() { doMove('trimmed'); });
      document.getElementById('paMoveToOld').addEventListener('click', function() { doMove('old'); });

      document.getElementById('paDeleteForever').addEventListener('click', async function() {
        if (!await fw.ui.confirm(
          '页面：' + pagePath + '\n\n' +
          '此操作不可撤销，HTML 文件和 pages.json 记录都会被永久删除。\n\n' +
          '确定继续？',
          { title: '删除页面', type: 'danger' }
        )) return;

        if (!await fw.ui.confirm(
          '真的要删除这个页面吗？',
          { title: '最终确认', type: 'danger' }
        )) return;

        const btn = this;
        btn.disabled = true;
        btn.textContent = '删除中…';

        fetch('/api/delete-page', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: pagePath })
        })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(async function(res) {
          if (res.ok && res.data.success) {
            await fw.ui.alert('页面已删除。\n\n2 秒后返回主页。', { type: 'success' });
            setTimeout(function() { location.href = '/'; }, 2000);
          } else {
            await fw.ui.alert('删除失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
            btn.disabled = false;
            btn.textContent = '删除页面';
          }
        })
        .catch(async function(e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          btn.disabled = false;
          btn.textContent = '删除页面';
        });
      });

      document.getElementById('paAllowMove').addEventListener('click', async function() {
        if (!await fw.ui.confirm(
          '授权后管理员凑够 2 票即可移动。',
          { title: '允许管理员移动', type: 'warn' }
        )) return;

        const btn = this;
        btn.disabled = true;
        btn.textContent = '授权中…';

        fetch('/api/owner-allow-move', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: pagePath })
        })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(async function(res) {
          if (res.ok) {
            await fw.ui.alert('已授权。管理员现在可以移动此页面。', { type: 'success' });
            record.allowMoveByAdmin = true;
            refreshAdminPanel();
          } else {
            await fw.ui.alert('失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
            btn.disabled = false;
            btn.textContent = '允许移动';
          }
        })
        .catch(async function(e) {
          await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          btn.disabled = false;
          btn.textContent = '允许移动';
        });
      });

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
        fetch('/api/page-source?path=' + encodeURIComponent(pagePath))
          .then(function(r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.text();
          })
          .then(function(text) {
            sourcePre.textContent = text;
            sourceLoaded = true;
          })
          .catch(function(e) {
            sourcePre.textContent = '加载失败：' + e.message;
          });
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

          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done).catch(fail);
          } else {
            // 兜底：老浏览器
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.left = '-9999px';
            document.body.appendChild(ta);
            ta.select();
            try {
              const ok = document.execCommand('copy');
              document.body.removeChild(ta);
              if (ok) done(); else fail();
            } catch (e) {
              document.body.removeChild(ta);
              fail();
            }
          }
        });
      }

      sourceClose.addEventListener('click', function() {
        sourceBlock.hidden = true;
      });

      (function initSourceEditor() {
        const btn = document.getElementById('paSourceEdit');
        if (!btn) return;

        const panel = document.createElement('div');
        panel.className = 'page-source-edit-panel';
        panel.id = 'paSourceEditPanel';
        panel.hidden = true;
        panel.innerHTML =
          '<div class="page-source-edit-header">' +
            '<span class="page-source-edit-title">编辑 · ' + esc(pagePath) + '</span>' +
            '<div class="page-source-edit-actions">' +
              '<span class="page-source-edit-status" id="paSourceEditStatus"></span>' +
              '<button type="button" class="page-source-edit-btn danger" id="paSourceEditDelete">删除草稿</button>' +
              '<button type="button" class="page-source-edit-btn" id="paSourceEditClose">关闭</button>' +
              '<button type="button" class="page-source-edit-btn primary" id="paSourceEditSave">保存</button>' +
            '</div>' +
          '</div>' +
          '<textarea class="page-source-edit-textarea" id="paSourceEditTextarea" spellcheck="false"></textarea>';

        const cardsEl = container.querySelector('.page-action-cards');
        if (cardsEl && cardsEl.parentNode) {
          cardsEl.parentNode.insertBefore(panel, cardsEl.nextSibling);
        } else {
          container.appendChild(panel);
        }

        const ta       = panel.querySelector('#paSourceEditTextarea');
        const statusEl = panel.querySelector('#paSourceEditStatus');
        const closeBtn = panel.querySelector('#paSourceEditClose');
        const saveBtn  = panel.querySelector('#paSourceEditSave');

        let isDirty = false;
        let isLoaded = false;
        let statusTimer = null;

        // 锁定区计算：
        //   可编辑段 = STYLE_START..STYLE_END 之间 / EDIT_START..EDIT_END 之间
        //   锁定段   = 其他所有（含标记本身）
        const STYLE_START_MARK = '<!-- STYLE_START -->';
        const STYLE_END_MARK   = '<!-- STYLE_END -->';
        const EDIT_START_MARK  = '<!-- EDIT_START -->';
        const EDIT_END_MARK    = '<!-- EDIT_END -->';

        let lockedRanges = [];   // [[start, end], ...]

        function computeLockedRanges(text) {
          const editables = [];

          function findEditable(startMark, endMark) {
            const a = text.indexOf(startMark);
            if (a === -1) return;
            const b = text.indexOf(endMark, a + startMark.length);
            if (b === -1) return;
            editables.push([a + startMark.length, b]);
          }

          findEditable(STYLE_START_MARK, STYLE_END_MARK);
          findEditable(EDIT_START_MARK, EDIT_END_MARK);

          editables.sort(function(x, y) { return x[0] - y[0]; });

          const ranges = [];
          let cursor = 0;
          for (let i = 0; i < editables.length; i++) {
            if (editables[i][0] > cursor) {
              ranges.push([cursor, editables[i][0]]);
            }
            cursor = editables[i][1];
          }
          if (cursor < text.length) ranges.push([cursor, text.length]);

          return ranges;
        }

        function isInsideLocked(pos) {
          for (let i = 0; i < lockedRanges.length; i++) {
            const r = lockedRanges[i];
            if (pos > r[0] && pos < r[1]) return true;
          }
          return false;
        }

        function rangeHitsLocked(start, end) {
          for (let i = 0; i < lockedRanges.length; i++) {
            const r = lockedRanges[i];
            if (start < r[1] && end > r[0]) return true;
          }
          return false;
        }

        // beforeinput 拦截
        ta.addEventListener('beforeinput', function(e) {
          if (!lockedRanges.length) return;

          const s  = this.selectionStart;
          const en = this.selectionEnd;
          const type = e.inputType || '';

          // 有选区：任何操作都要看选区是否碰到锁定区
          if (s !== en) {
            if (rangeHitsLocked(s, en)) {
              e.preventDefault();
            }
            return;
          }

          // 无选区：
          //   删除类看即将删除的字符是否在锁定区
          //   插入类看插入点是否在锁定区
          if (type === 'deleteContentBackward') {
            if (s > 0 && isInsideLocked(s - 1)) e.preventDefault();
            return;
          }
          if (type === 'deleteContentForward') {
            if (isInsideLocked(s)) e.preventDefault();
            return;
          }
          if (type === 'deleteByCut' || type === 'deleteByDrag') {
            e.preventDefault();
            return;
          }

          if (type.indexOf('insert') === 0) {
            if (isInsideLocked(s)) e.preventDefault();
          }
        });

        // 允许选中锁定内容（用户能看到），但 beforeinput 会阻止实际修改
        ta.addEventListener('select', function() {
        });

        // IME + Tab + Ctrl+S + 自动高度
        let composing = false;
        let previewTimer = null;

        function markDirty() {
          isDirty = true;
          clearTimeout(statusTimer);
          statusTimer = setTimeout(function() {
            statusEl.textContent = '未保存';
          }, 300);
        }

        function autoResize() {
          ta.style.height = 'auto';
          // 强制 reflow —— 否则 scrollHeight 可能返回旧值
          void ta.offsetHeight;
          // 完全展开：不设上限
          ta.style.height = ta.scrollHeight + 'px';
        }

        ta.addEventListener('compositionstart', function() { composing = true; });
        ta.addEventListener('compositionend', function() {
          composing = false;
          markDirty();
        });

        ta.addEventListener('input', function() {
          lockedRanges = computeLockedRanges(ta.value);
          autoResize();
          if (composing) return;
          markDirty();
        });

        ta.addEventListener('keydown', function(e) {
          if (e.key === 'Tab') {
            e.preventDefault();
            const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
            const tabSize = (cu && cu.tab_size) || 2;
            const indent = new Array(tabSize + 1).join(' ');
            const start = this.selectionStart;
            const end = this.selectionEnd;

            // 仅在可编辑区插入
            if (start === end && isInsideLocked(start)) {
              return;
            }
            if (start !== end && rangeHitsLocked(start, end)) {
              return;
            }

            this.value = this.value.slice(0, start) + indent + this.value.slice(end);
            this.selectionStart = this.selectionEnd = start + indent.length;
            lockedRanges = computeLockedRanges(this.value);
            autoResize();
            markDirty();
          }
        });

        ta.addEventListener('keydown', function(e) {
          if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
            e.preventDefault();
            save();
          }
        });

        function openPanel() {
          panel.hidden = false;
          if (isLoaded) { ta.focus(); return; }
          statusEl.textContent = '加载中…';
          ta.value = '';

          fetch('/api/page-content?path=' + encodeURIComponent(pagePath), {
            credentials: 'same-origin'
          })
            .then(function(r) {
              return r.json().then(function(d) { return { ok: r.ok, data: d }; });
            })
            .then(function(res) {
              if (!res.ok || typeof res.data.content !== 'string') {
                statusEl.textContent = '加载失败：' +
                  ((res.data && res.data.error) || '未知错误');
                return;
              }

              ta.value = res.data.content;
              lockedRanges = computeLockedRanges(ta.value);
              isLoaded = true;
              isDirty = false;
              statusEl.textContent = '已加载';
              autoResize();
              ta.focus();
            })
            .catch(function(e) {
              statusEl.textContent = '网络错误：' + e.message;
            });
        }

        function closePanel(force) {
          if (isDirty && !force) {
            window.fw.ui.confirm('有未保存的修改，确定关闭？', { type: 'warn' })
              .then(function(ok) { if (ok) closePanel(true); });
            return;
          }
          panel.hidden = true;
          isDirty = false;
        }

        async function save() {
          saveBtn.disabled = true;
          saveBtn.textContent = '保存中…';
          statusEl.textContent = '';

          try {
            // 提取可编辑段（STYLE 之间、EDIT 之间）
            const text = ta.value;
            const payload = { path: pagePath };

            function extract(startMark, endMark) {
              const a = text.indexOf(startMark);
              if (a === -1) return null;
              const b = text.indexOf(endMark, a + startMark.length);
              if (b === -1) return null;
              return text.slice(a + startMark.length, b);
            }

            const styleInner = extract(STYLE_START_MARK, STYLE_END_MARK);
            const editInner  = extract(EDIT_START_MARK, EDIT_END_MARK);

            if (styleInner !== null) payload.style = styleInner;
            if (editInner !== null)  payload.editable = editInner;

            // 无标记：发完整内容
            if (styleInner === null && editInner === null) {
              payload.content = text;
            }

            const r = await fetch('/api/page-content', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            });
            const data = await r.json();
            if (r.ok && data.success) {
              isDirty = false;
              statusEl.textContent = '已保存';
              await window.fw.ui.alert(
                '已保存。\n\nCloudflare Pages 正在重新部署，约 1 分钟后刷新页面即可看到。',
                { type: 'success' }
              );
              closePanel(true);
            } else {
              await window.fw.ui.alert(
                '保存失败：' + ((data && data.error) || '未知错误'),
                { type: 'error' }
              );
            }
          } catch (e) {
            await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
          } finally {
            saveBtn.disabled = false;
            saveBtn.textContent = '保存';
          }
        }

        // 删除草稿
        const deleteBtn = document.getElementById('paSourceEditDelete');
        if (deleteBtn) {
          deleteBtn.addEventListener('click', async function() {
            const ok = await window.fw.ui.confirm(
              '确定删除这个草稿？\n\n' +
              '草稿文件会被永久删除，无法恢复。',
              { title: '删除草稿', type: 'danger', okLabel: '删除' }
            );
            if (!ok) return;

            // 正在编辑时提醒未保存的内容会一起丢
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
                isDirty = false;   // 阻止 beforeunload 弹窗
                await window.fw.ui.alert('草稿已删除。', { type: 'success' });
                location.href = '/sandbox.html';
              } else {
                await window.fw.ui.alert(
                  '删除失败：' + ((data && data.error) || '未知错误'),
                  { type: 'error' }
                );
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

      const rateBtn = document.getElementById('paRate');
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
        rateScoreEl.textContent = s > 0 ? '+' + s : String(s);

        const my = rateData.myRating || 0;
        rateUpBtn.classList.toggle('active', my === 1);
        rateUpBtn.classList.toggle('up', my === 1);
        rateDownBtn.classList.toggle('active', my === -1);
        rateDownBtn.classList.toggle('down', my === -1);

        const raters = Array.isArray(rateData.raters) ? rateData.raters : [];
        const label = ' 为此页评分的人（' + raters.length + '）';
        rateRatersToggle.textContent = (ratersOpen ? '−' : '+') + label;

        if (!ratersOpen) return;

        if (!raters.length) {
          rateRatersBox.innerHTML = '<div class="rate-raters-empty">还没有人评分</div>';
          return;
        }

        rateRatersBox.innerHTML = raters.map(function(r) {
          const cls = r.rating > 0 ? 'up' : 'down';
          const sign = r.rating > 0 ? '+' : '';
          let nameHtml;
          if (r.username && typeof window.fw.displayName === 'function') {
            nameHtml = window.fw.displayName(r.username, r.userId);
          } else if (r.username) {
            nameHtml = esc(r.username);
          } else {
            nameHtml = '<span class="deleted-user">de-registered</span>';
          }
          return '<div class="rate-rater">' +
            '<span class="rate-rater-name">' + nameHtml + '</span>' +
            '<span class="rate-rater-score ' + cls + '">' + sign + r.rating + '</span>' +
          '</div>';
        }).join('');
      }

      function loadRateData() {
        rateScoreEl.textContent = '…';
        fetch('/api/page-ratings?path=' + encodeURIComponent(pagePath), {
          credentials: 'same-origin'
        })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(function(res) {
          if (res.ok) {
            rateData = res.data;
            rateLoaded = true;
            renderRate();
          } else {
            rateScoreEl.textContent = '—';
          }
        })
        .catch(function() { rateScoreEl.textContent = '—'; });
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

        // 再点一次相同的 → 取消
        let send = rating;
        if (rateData && rateData.myRating === rating) send = 0;

        fetch('/api/page-ratings', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: pagePath, rating: send })
        })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(function(res) {
          if (res.ok) {
            rateData = {
              score: res.data.score,
              count: res.data.count,
              myRating: res.data.myRating,
              raters: res.data.raters
            };
            rateLoaded = true;
            renderRate();
          } else {
            fw.ui.alert('评分失败：' + ((res.data && res.data.error) || '未知错误'), { type: 'error' });
          }
        })
        .catch(function(e) {
          fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        });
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

        if (ratersOpen) renderRate();   // 展开时刷新列表
      });

      const backlinksBtn = document.getElementById('paBacklinks');
      const backlinksPanel = document.getElementById('paBacklinksPanel');
      let backlinksLoaded = false;

      function stripTags(s) {
        return String(s == null ? '' : s).replace(/<[^>]*>/g, '');
      }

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
              const title = stripTags(l.title || p);
              let authorHtml = '';
              if (l.authorDeleted) {
                authorHtml = '<span class="backlink-author deleted-user">de-registered</span>';
              } else if (l.author) {
                const nameHtml = (typeof window.fw.displayName === 'function')
                  ? window.fw.displayName(l.author, l.authorId)
                  : esc(l.author);
                authorHtml = '<span class="backlink-author">' + nameHtml + '</span>';
              }
              return '<li>' +
                '<a href="/' + esc(p) + '">' +
                  '<span class="backlink-title">' + esc(title) + '</span>' +
                  authorHtml +
                '</a>' +
              '</li>';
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

        fetch('/api/backlinks?path=' + encodeURIComponent(pagePath), {
          credentials: 'same-origin'
        })
        .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
        .then(function(res) {
          if (!res.ok) throw new Error((res.data && res.data.error) || '加载失败');
          renderBacklinks(res.data.backlinks || []);
          backlinksLoaded = true;
        })
        .catch(function(e) {
          backlinksPanel.innerHTML =
            '<div class="backlinks-title">反向链接</div>' +
            '<div class="backlinks-error">加载失败：' + esc(e.message) + '</div>';
        });
      });
    })
    .catch(function(e) {
      console.error('[initPageActions] 失败:', e);
    });
})();