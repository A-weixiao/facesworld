// 子模块：作者块与共同创作者
// 挂载于 window.fw.pageActions.author
// 依赖 ctx：record / pagePath / esc / escapeAttr / closeAllBlocks
// 功能：渲染作者列表（原作者 + 共同创作者），支持原作者增删共同创作者，
//       支持外部协作者展示头像与主页链接

(function () {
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

    // 页面未收录到索引时无作者信息可供渲染
    if (!record || record._isEmpty) return;

    const authorBtn = document.getElementById('paAuthor');
    const authorBlock = document.getElementById('paAuthorBlock');
    if (!authorBtn || !authorBlock) return;

    // URL 白名单。仅允许 http(s):// 协议；allowRelative 为 true 时
    // 额外允许站内相对路径。不合法时返回空串。
    function safeUrl(url, allowRelative) {
      const s = String(url == null ? '' : url).trim();
      if (!s) return '';
      if (/^https?:\/\//i.test(s)) return s;
      if (allowRelative && /^\/[a-z0-9_\-\/]+$/.test(s)) return s;
      return '';
    }

    // ============================================================
    // 作者块渲染
    // ============================================================

    function renderAuthorBlock() {
      try {
        const authors = [];
        if (record.author) {
          authors.push({
            name: record.author,
            primary: true,
            label: '原作者',
            id: record.authorId,
          });
        }
        if (Array.isArray(record.coAuthors)) {
          record.coAuthors.forEach(function (ca) {
            if (!ca) return;
            let n, l, id;
            let isExt = false;
            let extAvatar = '';
            const extLinks = [];
            if (typeof ca === 'string') {
              n = ca;
              l = '共同创作者';
              id = null;
            } else if (ca && ca.name) {
              n = ca.name;
              l = ca.label || '共同创作者';
              id = ca.id != null ? ca.id : null;
              isExt = ca.external === true;
              if (isExt) {
                extAvatar = safeUrl(ca.avatar, true);
                if (Array.isArray(ca.links)) {
                  ca.links.forEach(function (lk) {
                    if (!lk || !lk.url) return;
                    const u = safeUrl(lk.url, false);
                    if (!u) return;
                    extLinks.push({
                      platform: String(lk.platform || '').trim() || '主页',
                      url: u,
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
                extLinks: extLinks,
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

        // roles 加载失败时不判断作者是否注销，避免误判
        const rolesLoadFailed = fw.rolesLoadFailed === true;

        const entries = authors.map(function (a) {
          let isDeleted = false;
          if (!a.external && !rolesLoadFailed && fw.rolesLoaded) {
            let isAlive;
            if (a.primary) {
              isAlive = fw.authorIsAlive({
                authorId: record.authorId,
                author: a.name,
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

        const primaryIsDeleted = entries.some(function (e) {
          return e.primary && e.isDeleted;
        });
        const hasCoAuthors = entries.some(function (e) {
          return !e.primary;
        });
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

        entries.forEach(function (a) {
          // 优先以 authorId 查询当前用户名。无 id 时回退至快照名。
          const liveName =
            typeof fw.liveUsername === 'function' ? fw.liveUsername(a.id, a.name) : a.name;

          const nameHtml = a.isDeleted ? 'de-registered' : esc(liveName);

          let avatarHtml;
          if (a.external && a.extAvatar) {
            avatarHtml = `<img class="page-author-avatar" src="${esc(a.extAvatar)}" alt="">`;
          } else if (typeof fw.renderAvatar === 'function') {
            avatarHtml = fw.renderAvatar(liveName, 'page-author-avatar', a.isDeleted, a.id);
          } else {
            avatarHtml = `<div class="page-author-avatar">${esc((liveName || '?').charAt(0).toUpperCase())}</div>`;
          }

          const innerContent = `${avatarHtml}<span class="page-author-name${a.isDeleted ? ' deleted-user' : ''}">${nameHtml}</span><span class="page-author-badge ${a.primary ? 'primary' : 'co'}">${esc(a.primary ? '原作者' : a.label || '共同创作者')}</span>`;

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

            // 外部协作者的移除不支持通过前端完成，需由站长在 GitHub 上
            // 手动编辑 pages.json。此处不渲染移除按钮，以免误导。
            html += '</span>';
          } else {
            html += `<span class="page-author-item"><a class="page-author-inner" href="${esc(window.fw.userLink(a.id != null ? a.id : liveName))}">${innerContent}</a>`;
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
          addBtn.addEventListener('click', function (e) {
            e.preventDefault();
            openCoauthorModal();
          });
        }

        const removeToggle = document.getElementById('paRemoveToggle');
        const listEl = authorBlock.querySelector('.page-author-list');
        if (removeToggle && listEl) {
          removeToggle.addEventListener('click', function () {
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
          removeBtns[ri].addEventListener('click', function (e) {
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
          extBtns[ei].addEventListener('click', function (e) {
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

          // 外部协作者的移除仅更新本地记录，不调用接口。
          // 实际数据需由站长在 GitHub 上修改 pages.json。
          if (isExternal) {
            record.coAuthors = (record.coAuthors || []).filter(function (ca) {
              const n = typeof ca === 'string' ? ca : ca && ca.name;
              return n !== name;
            });
            renderAuthorBlock();
            return;
          }

          fetch('/api/coauthor', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'remove', path: pagePath, name: name, userId: uid }),
          })
            .then(function (r) {
              return r.json().then(function (d) {
                return { ok: r.ok, data: d };
              });
            })
            .then(function (res) {
              if (res.ok && res.data.success) {
                record.coAuthors = (record.coAuthors || []).filter(function (ca) {
                  const n = typeof ca === 'string' ? ca : ca && ca.name;
                  return n !== name;
                });
                renderAuthorBlock();
              } else {
                fw.ui.alert('移除失败：' + ((res.data && res.data.error) || '未知错误'), {
                  type: 'error',
                });
                btn.disabled = false;
                btn.textContent = oldText;
              }
            })
            .catch(function (e) {
              fw.ui.alert('网络错误：' + e.message, { type: 'error' });
              btn.disabled = false;
              btn.textContent = oldText;
            });
        }
      } catch (e) {
        console.error('[renderAuthorBlock] 渲染失败:', e);
        authorBlock.innerHTML =
          '<div class="page-author-header"><span>本页作者</span></div>' +
          '<div class="page-author-empty">渲染失败：' +
          esc(e.message || String(e)) +
          '</div>';
      }
    }

    // ============================================================
    // 外部协作者弹窗
    // ============================================================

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

      const linksHtml = entry.extLinks
        .map(function (lk) {
          return `<a class="ext-link" href="${escapeAttr(lk.url)}" target="_blank" rel="noopener noreferrer">${esc(lk.platform)}<span class="ext-link-arrow">↗</span></a>`;
        })
        .join('');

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
      requestAnimationFrame(function () {
        overlay.classList.add('show');
      });

      function close() {
        overlay.classList.remove('show');
        setTimeout(function () {
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        }, 200);
      }

      document.getElementById('paExtClose').addEventListener('click', close);
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) close();
      });
      const onEsc = function (e) {
        if (e.key === 'Escape') {
          document.removeEventListener('keydown', onEsc);
          close();
        }
      };
      document.addEventListener('keydown', onEsc);
    }

    // ============================================================
    // 作者按钮与角色数据加载
    // ============================================================

    authorBtn.addEventListener('click', function () {
      const willOpen = authorBlock.hidden;
      closeAllBlocks('paAuthorBlock');
      if (!willOpen) {
        authorBlock.hidden = true;
        return;
      }
      authorBlock.hidden = false;

      renderAuthorBlock();

      // roles 尚未加载时，等待其完成后再渲染一次，以正确显示注销状态
      if (fw.rolesReady && !fw.rolesLoaded) {
        fw.rolesReady
          .then(function () {
            if (!authorBlock.hidden) renderAuthorBlock();
          })
          .catch(function (e) {
            console.error('[fw] 页面数据加载失败:', e);
          });
      }
    });

    // ============================================================
    // 添加共同创作者弹窗
    // ============================================================

    const coauthorModal = document.getElementById('paCoauthorModal');
    const coauthorInput = document.getElementById('paCoauthorInput');
    const coauthorLabel = document.getElementById('paCoauthorLabel');
    const coauthorError = document.getElementById('paCoauthorError');
    const coauthorCancel = document.getElementById('paCoauthorCancel');
    const coauthorSubmit = document.getElementById('paCoauthorSubmit');

    function openCoauthorModal() {
      coauthorInput.value = '';
      coauthorLabel.value = '';
      coauthorError.textContent = '';
      coauthorModal.hidden = false;
      coauthorInput.focus();
    }
    function closeCoauthorModal() {
      coauthorModal.hidden = true;
    }

    coauthorCancel.addEventListener('click', closeCoauthorModal);
    coauthorModal.addEventListener('click', function (e) {
      if (e.target === coauthorModal) closeCoauthorModal();
    });

    coauthorSubmit.addEventListener('click', function () {
      const input = coauthorInput.value.trim();
      const label = coauthorLabel.value.trim();

      if (!input) {
        coauthorError.textContent = '请输入用户名或用户 ID';
        return;
      }
      // 按码点计数：emoji 与扩展 CJK 均计为 1 个字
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
        body: JSON.stringify(payload),
      })
        .then(function (r) {
          return r.json().then(function (d) {
            return { ok: r.ok, data: d };
          });
        })
        .then(function (res) {
          if (res.ok && res.data.success) {
            if (!Array.isArray(record.coAuthors)) record.coAuthors = [];
            const newName = res.data.username;
            const newLabel = res.data.label || '共同创作者';
            const exists = record.coAuthors.some(function (ca) {
              const n = typeof ca === 'string' ? ca : ca && ca.name;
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
        .catch(function (e) {
          coauthorError.textContent = '网络错误：' + e.message;
        })
        .finally(function () {
          coauthorSubmit.disabled = false;
          coauthorSubmit.textContent = '添加';
        });
    });
  }

  window.fw.pageActions.author = { register: register };
})();
