// 子模块：标签管理
// 挂载于 window.fw.pageActions.tags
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

    // 页面未收录到索引时不提供标签操作
    if (!record || record._isEmpty) return;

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
        html +=
          '<button type="button" class="page-tags-add" id="paTagsAdd" title="添加标签">+</button>';
      }
      html += '</div>';

      if (!tags.length) {
        html += '<div class="page-tags-empty">暂无标签</div>';
      } else {
        html += '<div class="page-tags-list">';
        tags.forEach(function (t) {
          // 统一搜索页读 ?q=（原来写的是 ?tag=，但旧 search.html 从未
          // 读过这个参数 —— 一直是死链接。这里改成 ?q=，标签点击能直接
          // 进搜索页带出关键词）
          const href = '/search?q=' + encodeURIComponent(t);
          html +=
            '<span class="page-tag">' +
            '<a href="' +
            esc(href) +
            '" class="page-tag-link">' +
            esc(t) +
            '</a>';
          if (manageable) {
            html +=
              '<button type="button" class="page-tag-remove" data-tag="' +
              esc(t) +
              '" title="移除">−</button>';
          }
          html += '</span>';
        });
        html += '</div>';
      }

      if (manageable) {
        html +=
          '<div class="page-tags-add-row" id="paTagsAddRow" hidden>' +
          '<input type="text" id="paTagsInput" placeholder="输入标签，回车添加" autocomplete="off">' +
          '<button type="button" class="acc-btn primary" id="paTagsSubmit">添加</button>' +
          '<button type="button" class="acc-btn" id="paTagsCancel">取消</button>' +
          '<div class="auth-error" id="paTagsError"></div>' +
          '</div>';
      }

      tagsPanel.innerHTML = html;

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
          if (!t) {
            errEl.textContent = '请输入标签';
            return;
          }
          if (t.length > 30) {
            errEl.textContent = '标签不能超过 30 个字';
            return;
          }
          if (/[旧保留]/.test(t)) {
            errEl.textContent = '标签不能包含"旧"或"保留"';
            return;
          }
          if (localTags.indexOf(t) !== -1) {
            errEl.textContent = '该标签已存在';
            return;
          }
          if (localTags.length >= 20) {
            errEl.textContent = '标签数量已达上限';
            return;
          }

          submit.disabled = true;
          submit.textContent = '提交中…';
          errEl.textContent = '';

          fetch('/api/page/tags', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath, addTags: [t] }),
          })
            .then(function (r) {
              return r.json().then(function (d) {
                return { ok: r.ok, data: d };
              });
            })
            .then(function (res) {
              if (res.ok && res.data.success) {
                localTags = res.data.tags || localTags;
                input.value = '';
                const pending = res.data.pending || [];
                const isDraft = pagePath.indexOf('/drafts/') === 0;
                if (isDraft) {
                  fw.ui.alert(
                    '已添加。\n\n草稿的标签不单独审核——提交审核时，标签会连同页面一起被审核员看到。',
                    { type: 'info' },
                  );
                } else if (pending.length) {
                  fw.ui.alert(
                    '标签「' + pending[0] + '」是新标签，已提交审核。\n\n管理员通过后生效。',
                    { type: 'info' },
                  );
                }
                render();
                document.getElementById('paTagsAddRow').hidden = true;
              } else {
                errEl.textContent = (res.data && res.data.error) || '提交失败';
              }
            })
            .catch(function (e) {
              errEl.textContent = '网络错误：' + e.message;
            })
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

          fetch('/api/page/tags', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath, removeTags: [t] }),
          })
            .then(function (r) {
              return r.json().then(function (d) {
                return { ok: r.ok, data: d };
              });
            })
            .then(function (res) {
              if (res.ok && res.data.success) {
                localTags = res.data.tags || [];
                render();
              } else {
                fw.ui.alert('移除失败：' + ((res.data && res.data.error) || '未知错误'), {
                  type: 'error',
                });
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
      if (!willOpen) {
        tagsPanel.hidden = true;
        return;
      }
      tagsPanel.hidden = false;
      render();
    });
  }

  window.fw.pageActions.tags = { register: register };
})();
