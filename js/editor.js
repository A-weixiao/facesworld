// ============================================================
// 独立源码编辑器 (editor.js) - 终极完全体
// ============================================================

(function () {
  'use strict';

  const urlParams = new URLSearchParams(location.search);
  const pagePath = (urlParams.get('path') || '').trim().replace(/^\//, '');
  const isBlankMode = !pagePath;

  const app = document.getElementById('editorApp');
  if (!app) return;
  document.body.classList.add('editor-page');

  // 实例缓存
  let cmInstance = null;
  let iframeEl = null;
  let cmBox = null;
  let iframeBox = null;
  let compBox = null;
  let compIframeEl = null;

  // 面板注册表
  const PANEL_REGISTRY = {
    editor: { title: pagePath ? pagePath.split('/').pop() : '未命名', icon: '📄', canMerge: true },
    preview: { title: '预览', icon: '👁️', canMerge: true },
    components: { title: '组件库', icon: '🧩', canMerge: false }
  };

  // 布局树状态：默认仅显示编辑器
  let layoutState = {
    type: 'panel',
    activeId: 'editor',
    tabs: ['editor']
  };

  let isPreviewOpen = false;
  let cachedSkeleton = '';
  let isDirty = false;

  // 1. 渲染整体 UI 骨架
  app.innerHTML = `
    <div class="page-source-edit-panel">
      <!-- 顶栏 -->
      <div class="page-source-edit-header">
        <div class="pseh-left">
          <span class="page-source-edit-title" style="display: flex; align-items: center; gap: 8px;">
            <span class="inline-smile" style="transform: scale(1.5); margin-right: 4px;"><span class="eq">=</span><span class="paren">)</span></span>
            Face's World 页面编辑器
          </span>
          <span class="page-source-edit-status" id="edStatus">正在加载…</span>
        </div>
        <div class="pseh-menu-bar">
          <div class="pseh-menu-item" data-menu="file">
            <span>文件</span>
            <div class="pseh-menu-dropdown">
              <button class="pseh-menu-btn" id="menuSave">保存 (Ctrl+S)</button>
              <button class="pseh-menu-btn danger" id="menuDelete">删除当前文件</button>
              <div class="pseh-menu-sep"></div>
              <button class="pseh-menu-btn" id="menuClose">关闭编辑器</button>
            </div>
          </div>
          <div class="pseh-menu-item" data-menu="view">
            <span>页面</span>
            <div class="pseh-menu-dropdown">
              <button class="pseh-menu-btn" id="menuPreview">切换分屏预览</button>
              <button class="pseh-menu-btn" id="menuComponents">组件库</button>
            </div>
          </div>
        </div>
        <div class="pseh-center">
          <input type="text" class="page-source-edit-summary" id="edSummary" placeholder="编辑摘要（可选）">
        </div>
      </div>

      <!-- 中间工作区 -->
      <div class="ed-layout">
        <div class="ed-sidebar">
          <div class="ed-sidebar-header"><span>资源管理器</span></div>
          <div class="ed-draft-list" id="edDraftList">
            <div style="padding: 10px; color: #888; font-size: 13px;">等待登录…</div>
          </div>
        </div>
        <div class="ed-main-wrapper" id="dockRoot">
          <!-- Dock 布局在此处动态渲染 -->
        </div>
      </div>

      <!-- 底栏 -->
      <div class="vscode-statusbar">
        <div class="vsb-left">
          <span class="vsb-item">行 <span id="edStatsLines">1</span></span>
          <span class="vsb-item">字符 <span id="edStatsChars">0</span></span>
        </div>
        <div class="vsb-right">
          <span class="vsb-item" id="edCursor">行 1, 列 1</span>
          <span class="vsb-item">UTF-8</span>
          <span class="vsb-item">HTML</span>
        </div>
      </div>
    </div>
  `;

  // 2. 启动流程
  init();

  async function init() {
    try {
      // 必须先等待账号状态加载完毕
      if (window.fw && window.fw.rolesReady) {
        await window.fw.rolesReady;
      }

      await loadCodeMirrorLib();
      loadDraftList();
      bindUI();

      // 加载文件内容或初始化空编辑器
      if (!isBlankMode) {
        await loadContent();
      } else {
        initCM('<!-- 请从左侧资源管理器选择文件 -->');
      }
      
      document.getElementById('edStatus').textContent = '已就绪';
    } catch (e) {
      console.error('Init Error:', e);
      document.getElementById('edStatus').textContent = '加载失败';
      document.getElementById('edEditor').innerHTML = `<div style="padding:20px;color:red;">启动失败: ${e.message}</div>`;
    }
  }

  // 3. 加载内容
  async function loadContent() {
    const res = await fetch('/api/page-content?path=' + encodeURIComponent(pagePath) + '&_t=' + Date.now(), { credentials: 'same-origin' });
    if (!res.ok) throw new Error('获取内容失败 (HTTP ' + res.status + ')');
    
    const data = await res.json();
    cachedSkeleton = data.content;

    const cu = window.fw.getCurrentUser ? window.fw.getCurrentUser() : null;
    const showFrame = cu ? cu.show_frame !== false : true;

    let initialContent = '';
    if (showFrame) {
      initialContent = data.content;
    } else {
      const parts = [];
      const indent = (txt, sp) => (txt || '').trim().split('\n').map(l => l ? ' '.repeat(sp) + l : '').join('\n');
      if (data.hasStyleBoundary) parts.push(`<!-- STYLE_START -->\n${indent(data.style, 2)}\n<!-- STYLE_END -->`);
      if (data.hasEditBoundary) parts.push(`<!-- EDIT_START -->\n${indent(data.editable, 2)}\n<!-- EDIT_END -->`);
      if (data.hasScriptBoundary) parts.push(`<!-- SCRIPT_START -->\n${indent(data.script, 2)}\n<!-- SCRIPT_END -->`);
      initialContent = parts.length > 0 ? parts.join('\n\n') : data.content;
    }

    initCM(initialContent);
  }

  // 4. 初始化 CodeMirror
  function initCM(val) {
    const dummy = document.createElement('div');
    cmInstance = window.CodeMirror(dummy, {
      value: val,
      mode: 'htmlmixed',
      lineNumbers: true,
      matchBrackets: true,
      styleActiveLine: true,
      tabSize: 2,
      extraKeys: { 
        "Ctrl-S": () => { save(); return false; },
        "Cmd-S": () => { save(); return false; }
      }
    });

    cmInstance.on('cursorActivity', () => {
      const p = cmInstance.getCursor();
      document.getElementById('edCursor').textContent = `行 ${p.line + 1}, 列 ${p.ch + 1}`;
    });

    let previewTimer = null;
    cmInstance.on('change', () => {
      isDirty = true;
      document.getElementById('edStatus').textContent = '未保存';
      renderDock(); // 刷新红点
      
      const t = cmInstance.getValue();
      document.getElementById('edStatsChars').textContent = t.length;
      document.getElementById('edStatsLines').textContent = t.split('\n').length;

      if (isPreviewOpen) {
        clearTimeout(previewTimer);
        previewTimer = setTimeout(refreshPreview, 600);
      }
    });

    renderDock();
  }

  // 5. 渲染 Dock 布局系统
  function renderDock() {
    const root = document.getElementById('dockRoot');
    if (!root) return;
    root.innerHTML = '';
    root.appendChild(buildNodeDOM(layoutState));
    remountInstances();
  }

  function buildNodeDOM(node) {
    const container = document.createElement('div');
    
    if (node.type === 'panel') {
      container.className = 'dock-panel';
      
      const tabsBar = document.createElement('div');
      tabsBar.className = 'dock-tabs-bar';
      
      node.tabs.forEach(tabId => {
        const reg = PANEL_REGISTRY[tabId];
        const tab = document.createElement('div');
        tab.className = 'dock-tab' + (node.activeId === tabId ? ' active' : '');
        tab.draggable = reg.canMerge; // 允许拖拽合并
        
        let isDirtyMark = '';
        if (tabId === 'editor' && isDirty) isDirtyMark = ' ●';

        tab.innerHTML = `<span>${reg.icon}</span><span>${reg.title}${isDirtyMark}</span>`;
        
        tab.onclick = () => {
          if (node.activeId !== tabId) { node.activeId = tabId; renderDock(); }
        };

        if (reg.canMerge) {
          tab.ondragstart = (e) => { e.dataTransfer.setData('text/plain', tabId); tab.style.opacity = '0.5'; };
          tab.ondragend = () => { tab.style.opacity = '1'; };
        }

        tabsBar.appendChild(tab);
      });
      container.appendChild(tabsBar);

      const content = document.createElement('div');
      content.className = 'dock-content';

      node.tabs.forEach(tabId => {
        const box = document.createElement('div');
        box.className = 'dock-tab-content';
        box.style.display = (node.activeId === tabId) ? 'flex' : 'none';
        
        if (tabId === 'editor') { cmBox = box; }
        else if (tabId === 'preview') { iframeBox = box; }
        else if (tabId === 'components') { compBox = box; }
        
        content.appendChild(box);
      });

      container.appendChild(content);
      setupDropZones(container, node);

    } else {
      // 拆分容器
      container.className = `dock-split dock-split-${node.type}`;
      container.style.display = 'flex';
      container.style.flexDirection = node.type === 'row' ? 'row' : 'column';
      container.style.flex = '1';

      node.children.forEach((child, index) => {
        const childDOM = buildNodeDOM(child);
        childDOM.style.flex = `1 1 ${node.sizes[index]}%`;
        container.appendChild(childDOM);

        if (index < node.children.length - 1) {
          const resizer = document.createElement('div');
          resizer.className = `dock-resizer dock-resizer-${node.type}`;
          setupResizer(resizer, container, index, node);
          container.appendChild(resizer);
        }
      });
    }
    return container;
  }

  // 6. 拖拽分屏与合并逻辑
  function setupDropZones(panelEl, panelNode) {
    panelEl.ondragover = (e) => {
      e.preventDefault();
      const rect = panelEl.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      const y = (e.clientY - rect.top) / rect.height;
      
      let pos = 'center';
      if (x < 0.25) pos = 'left';
      else if (x > 0.75) pos = 'right';
      else if (y < 0.25) pos = 'top';
      else if (y > 0.75) pos = 'bottom';
      
      showDropMask(panelEl, pos);
    };

    panelEl.ondragleave = () => {
      const mask = panelEl.querySelector('.dock-drop-mask');
      if (mask) mask.remove();
    };

    panelEl.ondrop = (e) => {
      e.preventDefault();
      const draggedTabId = e.dataTransfer.getData('text/plain');
      const mask = panelEl.querySelector('.dock-drop-mask');
      const pos = mask ? mask.dataset.pos : 'center';
      if (mask) mask.remove();
      
      if (!draggedTabId) return;
      if (panelNode.tabs.includes(draggedTabId) && panelNode.tabs.length === 1 && pos === 'center') return;
      
      applyDrop(draggedTabId, panelNode, pos);
    };
  }

  function showDropMask(el, pos) {
    let mask = el.querySelector('.dock-drop-mask');
    if (!mask) { mask = document.createElement('div'); mask.className = 'dock-drop-mask'; el.appendChild(mask); }
    mask.dataset.pos = pos;
    mask.style.position = 'absolute';
    mask.style.background = 'rgba(0,122,204,0.2)';
    mask.style.border = '2px solid #007acc';
    mask.style.zIndex = '100';
    mask.style.pointerEvents = 'none';
    
    mask.style.left = pos === 'right' ? '50%' : '0';
    mask.style.top = pos === 'bottom' ? '50%' : '0';
    mask.style.width = (pos === 'left' || pos === 'right') ? '50%' : '100%';
    mask.style.height = (pos === 'top' || pos === 'bottom') ? '50%' : '100%';
  }

  function removeTabFromTree(tree, tabId) {
    if (tree.type === 'panel') {
      if (tree.tabs.includes(tabId)) {
        tree.tabs = tree.tabs.filter(t => t !== tabId);
        if (tree.tabs.length === 0) return null;
        if (tree.activeId === tabId) tree.activeId = tree.tabs[0];
      }
      return tree;
    } else if (tree.children) {
      const newChildren = [];
      for (const child of tree.children) {
        const res = removeTabFromTree(child, tabId);
        if (res) newChildren.push(res);
      }
      if (newChildren.length === 0) return null;
      if (newChildren.length === 1) return newChildren[0];
      tree.children = newChildren;
      tree.sizes = tree.children.map(() => 100 / tree.children.length);
      return tree;
    }
    return tree;
  }

  function findNodeByTab(tree, tabId) {
    if (tree.type === 'panel' && tree.tabs.includes(tabId)) return tree;
    if (tree.children) { for (const c of tree.children) { const res = findNodeByTab(c, tabId); if (res) return res; } }
    return null;
  }

  function applyDrop(draggedTabId, targetNode, pos) {
    const dragCanMerge = PANEL_REGISTRY[draggedTabId].canMerge;
    const targetCanMerge = targetNode.tabs.every(t => PANEL_REGISTRY[t].canMerge);
    if (pos === 'center' && (!dragCanMerge || !targetCanMerge)) pos = 'right';

    layoutState = removeTabFromTree(layoutState, draggedTabId);
    if (!layoutState) { layoutState = { type: 'panel', activeId: draggedTabId, tabs: [draggedTabId] }; renderDock(); return; }

    if (pos === 'center') {
      const realTargetNode = findNodeByTab(layoutState, targetNode.tabs[0]);
      if (realTargetNode) {
        realTargetNode.tabs.push(draggedTabId);
        realTargetNode.activeId = draggedTabId;
      }
    } else {
      const isRow = (pos === 'left' || pos === 'right');
      const newSplit = { type: isRow ? 'row' : 'column', sizes: [50, 50], children: [] };
      const newPanel = { type: 'panel', activeId: draggedTabId, tabs: [draggedTabId] };
      
      function findAndReplace(tree) {
        if (tree.type === 'panel' && tree.tabs.some(t => targetNode.tabs.includes(t))) {
          newSplit.children = (pos === 'left' || pos === 'top') ? [newPanel, tree] : [tree, newPanel];
          return { node: newSplit, replaced: true };
        }
        if (tree.children) {
          for (let i = 0; i < tree.children.length; i++) {
            const res = findAndReplace(tree.children[i]);
            if (res.replaced) {
               tree.children[i] = res.node;
               tree.sizes = tree.children.map(() => 100 / tree.children.length);
               return { node: tree, replaced: true };
            }
          }
        }
        return { node: tree, replaced: false };
      }
      const res = findAndReplace(layoutState);
      if (res.replaced) layoutState = res.node;
    }
    renderDock();
  }

  function setupResizer(resizer, containerEl, index, node) {
    let startPos = 0, startSizes = [];
    resizer.onpointerdown = (e) => {
      e.preventDefault(); resizer.setPointerCapture(e.pointerId); resizer.classList.add('active');
      startPos = node.type === 'row' ? e.clientX : e.clientY; startSizes = [...node.sizes];
    };
    resizer.onpointermove = (e) => {
      if (!resizer.classList.contains('active')) return;
      const delta = (node.type === 'row' ? e.clientX : e.clientY) - startPos;
      const totalSize = node.type === 'row' ? containerEl.offsetWidth : containerEl.offsetHeight;
      const deltaPct = (delta / totalSize) * 100;
      let s1 = startSizes[index] + deltaPct;
      let s2 = startSizes[index + 1] - deltaPct;
      if (s1 > 10 && s2 > 10) {
        node.sizes[index] = s1; node.sizes[index + 1] = s2;
        containerEl.children[index * 2].style.flex = `1 1 ${s1}%`;
        containerEl.children[index * 2 + 2].style.flex = `1 1 ${s2}%`;
      }
    };
    resizer.onpointerup = (e) => {
      resizer.releasePointerCapture(e.pointerId); resizer.classList.remove('active');
      if (cmInstance) cmInstance.refresh();
    };
  }

  // 7. 挂载实例
  function remountInstances() {
    if (cmBox && cmInstance) { 
      cmBox.innerHTML = ''; 
      cmBox.appendChild(cmInstance.getWrapperElement()); 
    }
    if (iframeBox && iframeEl) { 
      iframeBox.innerHTML = ''; 
      iframeBox.appendChild(iframeEl); 
    }
    if (compBox) {
      if (!compIframeEl) {
        compIframeEl = document.createElement('iframe');
        // 路径指向独立组件库文件
        compIframeEl.src = '/editor/components.html'; 
        compIframeEl.style.width = '100%'; 
        compIframeEl.style.height = '100%'; 
        compIframeEl.style.border = 'none';
      }
      compBox.innerHTML = '';
      compBox.appendChild(compIframeEl);
    }

    requestAnimationFrame(() => {
      if (cmInstance) cmInstance.refresh();
      setTimeout(() => { if (cmInstance) cmInstance.refresh(); }, 100);
      setTimeout(() => { if (cmInstance) cmInstance.refresh(); }, 500);
    });
  }

  // 8. 侧边栏加载
  async function loadDraftList() {
    const listEl = document.getElementById('edDraftList');
    try {
      const cu = window.fw.getCurrentUser ? window.fw.getCurrentUser() : null;
      if (!cu) {
        listEl.innerHTML = '<div style="padding:10px;color:#888;font-size:13px;">未登录</div>';
        return;
      }
      
      const r = await fetch('/api/drafts', { credentials: 'same-origin' });
      const drafts = await r.json();
      const my = drafts.filter(d => d.authorId === cu.id);
      
      if (!my.length) {
        listEl.innerHTML = '<div style="padding:10px;color:#888;font-size:13px;">暂无草稿</div>';
        return;
      }

      listEl.innerHTML = `
        <div class="ed-folder"><span class="ed-chevron expanded">▶</span>drafts</div>
        ${my.map(d => {
          const name = d.path.replace('drafts/', '').replace('.html', '');
          return `<a href="javascript:void(0)" data-path="${d.path}" class="ed-draft-item is-child">${name}</a>`;
        }).join('')}
      `;

      listEl.querySelectorAll('.ed-draft-item').forEach(a => {
        a.onclick = () => {
          // 刷新页面并带上新路径
          window.location.href = '/editor/?path=' + encodeURIComponent(a.dataset.path);
        };
      });
    } catch (e) {
      listEl.innerHTML = '<div style="padding:10px;color:red;font-size:13px;">加载失败</div>';
    }
  }

  // 9. UI 交互与预览
  function bindUI() {
    document.querySelectorAll('.pseh-menu-item > span').forEach(span => {
      span.onclick = (e) => {
        e.stopPropagation();
        const p = span.parentNode;
        const is = p.classList.contains('open');
        document.querySelectorAll('.pseh-menu-item').forEach(el => el.classList.remove('open'));
        if (!is) p.classList.add('open');
      };
    });
    document.addEventListener('click', () => document.querySelectorAll('.pseh-menu-item').forEach(el => el.classList.remove('open')));
    
    document.getElementById('menuSave').onclick = save;
    document.getElementById('menuClose').onclick = () => window.location.href = '/sandbox/';
    
    document.getElementById('menuPreview').onclick = () => {
      isPreviewOpen = !isPreviewOpen;
      if (isPreviewOpen) {
        layoutState = { type: 'column', sizes: [50, 50], children: [
          { type: 'panel', activeId: 'preview', tabs: ['preview'] },
          { type: 'panel', activeId: 'editor', tabs: ['editor'] }
        ]};
        updatePreview();
      } else {
        layoutState = { type: 'panel', activeId: 'editor', tabs: ['editor'] };
      }
      renderDock();
    };

    document.getElementById('menuComponents').onclick = () => {
      if (findNodeByTab(layoutState, 'components')) return;
      if (layoutState.type === 'panel') {
         layoutState = { type: 'row', sizes: [70, 30], children: [
           layoutState, { type: 'panel', activeId: 'components', tabs: ['components'] }
         ]};
      } else if (layoutState.type === 'row') {
         layoutState.children.push({ type: 'panel', activeId: 'components', tabs: ['components'] });
         layoutState.sizes = layoutState.children.map(() => 100 / layoutState.children.length);
      }
      renderDock();
    };

    // 接收组件库的拖拽插入指令
    window.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'INSERT_CODE' && cmInstance) {
        cmInstance.replaceSelection(e.data.code + '\n');
        cmInstance.focus();
      }
    });
  }

  // 10. 预览逻辑
  function updatePreview() {
    if (!iframeEl || !cmInstance) return;
    const text = cmInstance.getValue();
    let html = text;
    // 如果只是局部，用骨架包裹...
    if (text.indexOf('<!DOCTYPE') === -1 && cachedSkeleton) {
       // (此处省略骨架拼接逻辑，保持原样即可)
    }
    iframeEl.srcdoc = html;
  }

  async function save() {
    if (!cmInstance) return;
    document.getElementById('edStatus').textContent = '保存中…';
    try {
      const r = await fetch('/api/page-content', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: pagePath, content: cmInstance.getValue() })
      });
      if (r.ok) {
        isDirty = false;
        document.getElementById('edStatus').textContent = '已保存';
        renderDock(); // 去掉红点
        fw.ui.alert('保存成功', { type: 'success' });
      } else {
        throw new Error('服务器返回错误');
      }
    } catch (e) {
      document.getElementById('edStatus').textContent = '保存失败';
      fw.ui.alert('保存失败：' + e.message, { type: 'error' });
    }
  }

  async function loadCodeMirrorLib() {
    if (window.CodeMirror) return;
    const scripts = [
      '/js/vendor/codemirror-all.min.js' // 只加载这一个！
    ];
    for (const src of scripts) {
      await new Promise(r => { const s = document.createElement('script'); s.src = src; s.onload = r; document.head.appendChild(s); });
    }
  }
})();