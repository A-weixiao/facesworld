// 子模块：重命名（标题 + 文件名）
// 挂载于 window.fw.pageActions.rename
// 依赖 ctx：record / pagePath / esc / closeAllBlocks
// 说明：草稿仅支持修改标题，文件名创建后不可改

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

    // 页面未收录到索引时不提供重命名
    if (!record || record._isEmpty) return;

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

      // 草稿仅修改标题。路径变动会影响审核记录，故不开放文件名修改。
      if (isDraftPath) {
        renamePanel.innerHTML =
          '<div class="page-rename-header"><span>重命名标题</span></div>' +
          '<div class="page-rename-row">' +
          '<label class="page-rename-label">标题</label>' +
          '<input type="text" id="paRenameTitle" value="' +
          esc(record.title || '') +
          '" autocomplete="off">' +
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
          '<input type="text" id="paRenameTitle" value="' +
          esc(record.title || '') +
          '" autocomplete="off">' +
          '</div>' +
          '<div class="page-rename-row">' +
          '<label class="page-rename-label">文件名</label>' +
          '<input type="text" id="paRenamePath" value="' +
          esc(oldPathNoExt) +
          '" autocomplete="off">' +
          '<span class="page-rename-suffix">.html</span>' +
          '</div>' +
          '<div class="page-rename-hint">只能包含小写字母、数字、连字符</div>' +
          '<div class="auth-error" id="paRenameError"></div>' +
          '<div class="page-rename-actions">' +
          '<button type="button" class="acc-btn primary" id="paRenameSubmit">保存</button>' +
          '</div>';
      }

      const titleInput = document.getElementById('paRenameTitle');
      const pathInput = document.getElementById('paRenamePath');
      const errEl = document.getElementById('paRenameError');
      const submitBtn = document.getElementById('paRenameSubmit');

      titleInput.addEventListener('input', function () {
        errEl.textContent = '';
      });
      if (pathInput) {
        pathInput.addEventListener('input', function () {
          errEl.textContent = '';
        });
      }

      submitBtn.addEventListener('click', async function () {
        const newTitle = titleInput.value.trim();
        const isDraftPath = pagePath.indexOf('/drafts/') === 0;

        // 草稿：仅处理标题
        if (isDraftPath) {
          if (!newTitle) {
            errEl.textContent = '标题不能为空';
            return;
          }
          if (newTitle === record.title) {
            errEl.textContent = '没有变化';
            return;
          }

          submitBtn.disabled = true;
          submitBtn.textContent = '保存中…';
          errEl.textContent = '';

          try {
            const r = await fetch('/api/draft/rename', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: pagePath, title: newTitle }),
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

        // 正式页面：修改标题与 / 或文件名
        const newPathNoExt = pathInput.value.trim().replace(/\.html?$/i, '');

        if (!newTitle) {
          errEl.textContent = '标题不能为空';
          return;
        }
        if (!newPathNoExt) {
          errEl.textContent = '文件名不能为空';
          return;
        }

        if (!/^[a-z0-9\-]+$/.test(newPathNoExt)) {
          errEl.textContent = '文件名只能包含小写字母、数字、连字符';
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
            '文件名将从：\n  ' +
              oldPathOnly +
              '\n改为：\n  ' +
              newPathNoExt +
              '\n\n页面 URL 会改变。旧链接将失效。确定继续？',
            { title: '重命名', type: 'warn' },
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

          const r = await fetch('/api/page/rename', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const data = await r.json();

          if (r.ok && data.success) {
            if (pathChanged) {
              await fw.ui.alert(
                '重命名成功。\n\n页面已移至：/' + data.to + '\n\n即将跳转到新地址。',
                { type: 'success' },
              );
              // 防止出现双斜杠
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
      if (!willOpen) {
        renamePanel.hidden = true;
        return;
      }
      renamePanel.hidden = false;
      render();
    });
  }

  window.fw.pageActions.rename = { register: register };
})();
