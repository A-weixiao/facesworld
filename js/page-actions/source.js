// 子模块：源代码展示（只读）
// 挂载于 window.fw.pageActions.source
// 依赖 ctx：container / pagePath / closeAllBlocks
// 说明：paSourceBlock 由主入口模板渲染，本模块直接复用。
//
// 这里曾经有一段内置的 CodeMirror 编辑器，用来在页面里直接改草稿。它被
// 移除了：内嵌编辑器的滚动区高度、样式加载、骨架锁行在 SPA 里反复出问题，
// 维护成本高于收益。真正的编辑现在由桌面应用负责（站点 /editor.html 介绍）。

(function () {
  'use strict';
  window.fw = window.fw || {};
  window.fw.pageActions = window.fw.pageActions || {};

  function register(ctx) {
    const fw = window.fw;
    const pagePath = ctx.pagePath;
    const closeAllBlocks = ctx.closeAllBlocks;

    const btnSource = document.getElementById('paSource');

    // ============================================================
    // 1. 源代码展示面板（只读）
    // ============================================================

    const sourceBlock = document.getElementById('paSourceBlock');
    if (!sourceBlock) return;

    const sourcePre = document.getElementById('paSourcePre');
    const sourceCopy = document.getElementById('paSourceCopy');
    const sourceClose = document.getElementById('paSourceClose');
    let sourceLoaded = false;

    if (btnSource) {
      btnSource.addEventListener('click', async function () {
        const willOpen = sourceBlock.hidden;
        closeAllBlocks('paSourceBlock');
        if (!willOpen) {
          sourceBlock.hidden = true;
          return;
        }
        sourceBlock.hidden = false;

        if (sourceLoaded) return;
        sourcePre.textContent = '正在加载…';

        try {
          const r = await fetch('/api/page/source?path=' + encodeURIComponent(pagePath));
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
      sourceCopy.addEventListener('click', function () {
        const text = sourcePre.textContent || '';
        if (!text || text === '正在加载…') {
          fw.ui.alert('暂无内容可复制', { type: 'warn' });
          return;
        }
        fw.util
          .copyText(text)
          .then(() => {
            sourceCopy.textContent = '已复制';
            setTimeout(() => {
              sourceCopy.textContent = '复制';
            }, 1500);
          })
          .catch(() => {
            fw.ui.alert('复制失败，请手动选中复制', { type: 'error' });
          });
      });
    }

    if (sourceClose) {
      sourceClose.addEventListener('click', function () {
        sourceBlock.hidden = true;
      });
    }
  }

  window.fw.pageActions.source = { register: register };
})();
