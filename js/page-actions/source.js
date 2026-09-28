// page-actions 子模块：源代码展示 + 编辑源代码面板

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

        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(fail);
        } else {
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
      panel.innerHTML = `
        <div class="page-source-edit-header">
          <span class="page-source-edit-title">编辑 · ${esc(pagePath)}</span>
          <div class="page-source-edit-actions">
            <span class="page-source-edit-status" id="paSourceEditStatus"></span>
            <button type="button" class="page-source-edit-btn danger" id="paSourceEditDelete">删除草稿</button>
            <button type="button" class="page-source-edit-btn" id="paSourceEditClose">关闭</button>
            <button type="button" class="page-source-edit-btn primary" id="paSourceEditSave">保存</button>
          </div>
        </div>
        <textarea class="page-source-edit-textarea" id="paSourceEditTextarea" spellcheck="false"></textarea>`;

      container.appendChild(panel);

      const ta       = panel.querySelector('#paSourceEditTextarea');
      const statusEl = panel.querySelector('#paSourceEditStatus');
      const closeBtn = panel.querySelector('#paSourceEditClose');
      const saveBtn  = panel.querySelector('#paSourceEditSave');

      let isDirty = false;
      let isLoaded = false;
      let statusTimer = null;

      const STYLE_START_MARK = '<!-- STYLE_START -->';
      const STYLE_END_MARK   = '<!-- STYLE_END -->';
      const EDIT_START_MARK  = '<!-- EDIT_START -->';
      const EDIT_END_MARK    = '<!-- EDIT_END -->';

      let lockedRanges = [];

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

      ta.addEventListener('beforeinput', function(e) {
        if (!lockedRanges.length) return;

        const s  = this.selectionStart;
        const en = this.selectionEnd;
        const type = e.inputType || '';

        if (s !== en) {
          if (rangeHitsLocked(s, en)) e.preventDefault();
          return;
        }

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

      let composing = false;

      function markDirty() {
        isDirty = true;
        clearTimeout(statusTimer);
        statusTimer = setTimeout(function() {
          statusEl.textContent = '未保存';
        }, 300);
      }

      function autoResize() {
        ta.style.height = 'auto';
        void ta.offsetHeight;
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

          if (start === end && isInsideLocked(start)) return;
          if (start !== end && rangeHitsLocked(start, end)) return;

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

        (async function() {
          try {
            const r = await fetch('/api/page-content?path=' + encodeURIComponent(pagePath), {
              credentials: 'same-origin'
            });
            const res = await r.json();
            if (!r.ok || typeof res.content !== 'string') {
              statusEl.textContent = '加载失败：' + ((res && res.error) || '未知错误');
              return;
            }

            ta.value = res.content;
            lockedRanges = computeLockedRanges(ta.value);
            isLoaded = true;
            isDirty = false;
            statusEl.textContent = '已加载';
            autoResize();
            ta.focus();
          } catch (e) {
            statusEl.textContent = '网络错误：' + e.message;
          }
        })();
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

      async function save() {
        saveBtn.disabled = true;
        saveBtn.textContent = '保存中…';
        statusEl.textContent = '';

        try {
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

      btn.addEventListener('click', openPanel);
      closeBtn.addEventListener('click', function() { closePanel(); });
      saveBtn.addEventListener('click', save);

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
  }

  window.fw.pageActions.source = { register: register };
})();