// 子模块：源代码展示与编辑
// 挂载于 window.fw.pageActions.source
// 依赖 ctx：pagePath / closeAllBlocks
// 说明：paSourceBlock 由主入口模板渲染，本模块直接复用；
//       paSourceEditPanel 仅草稿页使用，由本模块创建

(function() {
  'use strict';
  window.fw = window.fw || {};
  window.fw.pageActions = window.fw.pageActions || {};

  function register(ctx) {
    const fw = window.fw;
    const container = ctx.container;
    const pagePath = ctx.pagePath;
    const closeAllBlocks = ctx.closeAllBlocks;

    const btnSource = document.getElementById('paSource');
    const btnEdit   = document.getElementById('paSourceEdit');

    // ============================================================
    // 源代码展示面板（只读）。DOM 由主入口模板提供。
    // ============================================================

    const sourceBlock = document.getElementById('paSourceBlock');
    if (!sourceBlock) return;

    const sourcePre = document.getElementById('paSourcePre');
    const sourceCopy = document.getElementById('paSourceCopy');
    const sourceClose = document.getElementById('paSourceClose');
    let sourceLoaded = false;

    if (btnSource) {
      btnSource.addEventListener('click', async function() {
        const willOpen = sourceBlock.hidden;
        closeAllBlocks('paSourceBlock');
        if (!willOpen) { sourceBlock.hidden = true; return; }
        sourceBlock.hidden = false;

        if (sourceLoaded) return;
        sourcePre.textContent = '正在加载…';

        try {
          const r = await fetch('/api/page-source?path=' + encodeURIComponent(pagePath));
          if (!r.ok) throw new Error('HTTP ' + r.status);
          const text = await r.text();
          sourcePre.textContent = text;
          sourceLoaded = true;
        } catch (e) {
          sourcePre.textContent = '加载失败：' + e.message;
        }
      });
    }

    if (sourceCopy) {
      sourceCopy.addEventListener('click', function() {
        const text = sourcePre.textContent || '';
        if (!text || text === '正在加载…') {
          fw.ui.alert('暂无内容可复制', { type: 'warn' });
          return;
        }
        fw.util.copyText(text).then(() => {
          sourceCopy.textContent = '已复制';
          setTimeout(() => { sourceCopy.textContent = '复制'; }, 1500);
        }).catch(() => {
          fw.ui.alert('复制失败，请手动选中复制', { type: 'error' });
        });
      });
    }

    if (sourceClose) {
      sourceClose.addEventListener('click', function() {
        sourceBlock.hidden = true;
      });
    }

    // ============================================================
    // 轻量编辑面板（仅草稿页）
    // ============================================================

    if (!btnEdit) return;

    const editPanel = document.createElement('div');
    editPanel.className = 'page-source-edit-panel';
    editPanel.id = 'paSourceEditPanel';
    editPanel.hidden = true;
    editPanel.innerHTML = `
      <div class="page-source-edit-header">
        <span class="page-source-edit-title">正文编辑 · ${fw.esc(pagePath)}</span>
        <div class="page-source-edit-actions">
          <span class="page-source-edit-status" id="paSourceEditStatus"></span>
          <button type="button" class="page-source-edit-btn" id="paSourceEditClose">关闭</button>
          <button type="button" class="page-source-edit-btn primary" id="paSourceEditSave">保存</button>
        </div>
      </div>
      <textarea class="page-source-edit-textarea" id="paSourceEditTextarea" spellcheck="false" style="min-height: 500px; width: 100%; font-family: monospace; font-size: 14px; padding: 10px;"></textarea>
    `;
    container.appendChild(editPanel);

    const textarea = document.getElementById('paSourceEditTextarea');
    const statusEl = document.getElementById('paSourceEditStatus');
    const closeBtn = document.getElementById('paSourceEditClose');
    const saveBtn = document.getElementById('paSourceEditSave');

    let isLoaded = false;
    let hasBoundary = false; // 记录该草稿是否支持局部写入

    btnEdit.addEventListener('click', async function() {
      const willOpen = editPanel.hidden;
      closeAllBlocks('paSourceEditPanel');
      if (!willOpen) { editPanel.hidden = true; return; }
      editPanel.hidden = false;

      if (isLoaded) return;

      statusEl.textContent = '加载中…';
      try {
        const res = await fetch('/api/page-content?path=' + encodeURIComponent(pagePath), { credentials: 'same-origin' });
        const data = await res.json();
        if (res.ok) {
          // 如果服务端返回了 hasEditBoundary，说明有 <!-- EDIT_START --> 标记
          hasBoundary = !!data.hasEditBoundary;
          
          if (hasBoundary) {
            // 有标记：只显示 editable 区（正文）
            textarea.value = data.editable;
            statusEl.textContent = '已加载（仅正文）';
          } else {
            // 老数据或无标记：退回显示完整源码
            textarea.value = data.content;
            statusEl.textContent = '已加载（完整 HTML）';
          }
          isLoaded = true;
        } else {
          statusEl.textContent = '加载失败';
        }
      } catch (e) {
        statusEl.textContent = '网络错误';
      }
    });

    closeBtn.addEventListener('click', () => { editPanel.hidden = true; });

    saveBtn.addEventListener('click', async function() {
      saveBtn.disabled = true;
      saveBtn.textContent = '保存中…';
      statusEl.textContent = '';

      // 根据是否有标记，决定发给后端的参数
      const payload = { path: pagePath };
      if (hasBoundary) {
        payload.editable = textarea.value; // 局部写入
      } else {
        payload.content = textarea.value;  // 完整写入
      }

      try {
        const res = await fetch('/api/page-content', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        const data = await res.json();
        if (res.ok) {
          statusEl.textContent = '已保存';
          fw.ui.alert('保存成功。约 1 分钟后重新部署生效。', { type: 'success' });
        } else {
          statusEl.textContent = '保存失败';
          fw.ui.alert('保存失败：' + (data.error || '未知错误'), { type: 'error' });
        }
      } catch (e) {
        statusEl.textContent = '网络错误';
        fw.ui.alert('网络错误：' + e.message, { type: 'error' });
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = '保存';
      }
    });
  }

  window.fw.pageActions.source = { register: register };
})();