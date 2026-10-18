// ============================================================
// 独立源码编辑器 - 多文件 & 默认上方预览 & 拖拽分屏
// ============================================================

(function () {
  'use strict';

  const urlParams = new URLSearchParams(location.search);
  const initPath = (urlParams.get('path') || '').trim().replace(/^\//, '');
  const isBlankMode = !initPath;

  const app = document.getElementById('editorApp');
  if (!app) return;
  document.body.classList.add('editor-page');

  // 实例缓存 (确保 DOM 重绘时实例不丢失)
  let cmInstance = null;
  let iframeEl = null; // 预览 iframe
  let compIframeEl = null; // 组件库 iframe (新增)
  let cmBox = null;
  let iframeBox = null;
  let compBox = null; // 新增

  // 面板注册表
  const PANEL_REGISTRY = {
    editor: { title: initPath ? initPath.split('/').pop() : '未命名', icon: '📄', canMerge: true },
    preview: { title: '预览', icon: '👁️', canMerge: true },
    components: { title: '组件库', icon: '🧩', canMerge: false }
  };

  // 多文件文档管理
  const openDocs = new Map(); // 格式: { path: { doc: CodeMirror.Doc, dirty: boolean } }
  let activeFilePath = initPath || '';
  let isPreviewOpen = false;
  let cachedSkeletons = {}; // 缓存原始骨架

  // 布局树状态：默认上下分屏（预览在上，代码在下）
  let layoutState = {
    type: 'column', // column 是上下，row 是左右
    sizes: [50, 50],
    children: [
      { type: 'panel', activeId: 'preview', tabs: ['preview'] },
      { type: 'panel', activeId: 'editor', tabs: ['editor'] }
    ]
  };

  // 初始 HTML 骨架
  app.innerHTML = `
    <div class="page-source-edit-panel">
      <div class="page-source-edit-header">
        <div class="pseh-left">
          <span class="page-source-edit-title" style="display: flex; align-items: center; gap: 8px;">
            <span class="inline-smile" style="font-size: 1.5em; margin-right: 4px; vertical-align: -2px;"><span class="eq">=</span><span class="paren">)</span></span>
            Face's World 页面编辑器
          </span>
          <span class="page-source-edit-status" id="edStatus">已加载</span>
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
          <div class="pseh-menu-item" data-menu="page">
            <span>页面</span>
            <div class="pseh-menu-dropdown">
              <button class="pseh-menu-btn" id="menuPreview">预览</button>
              <button class="pseh-menu-btn" id="menuComponents">组件库</button>
            </div>
          </div>
        </div>
        <div class="pseh-center">
          <input type="text" class="page-source-edit-summary" id="edSummary" placeholder="编辑摘要（可选）">
        </div>
      </div>

      <div class="ed-layout">
        <div class="ed-sidebar">
          <div class="ed-sidebar-header"><span>资源管理器</span></div>
          <div class="ed-draft-list" id="edDraftList"></div>
        </div>

        <div class="ed-main-wrapper" id="dockRoot"></div>

      </div>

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

  init();

  async function init() {
    try {
      loadDraftList();
      if (window.fw && window.fw.rolesReady) await window.fw.rolesReady;
      await loadCodeMirrorLib();
      
      // 初始化空的 CodeMirror
      const dummy = document.createElement('div');
      cmInstance = window.CodeMirror(dummy, {
        mode: 'htmlmixed', lineNumbers: true, matchBrackets: true, styleActiveLine: true, tabSize: 2,
        extraKeys: { 
          "Ctrl-S": () => { save(); return false; },
          "Cmd-S": () => { save(); return false; }
        }
      });

      cmInstance.on('cursorActivity', () => {
        const p = cmInstance.getCursor();
        document.getElementById('edCursor').textContent = `行 ${p.line + 1}, 列 ${p.ch + 1}`;
      });

      cmInstance.on('change', () => {
        if (!activeFilePath) return;
        const d = openDocs.get(activeFilePath);
        if (d && !d.dirty) {
          d.dirty = true;
          document.getElementById('edStatus').textContent = '未保存';
          renderDock(); // 刷新 Tab 显示红点
        }
        const t = cmInstance.getValue();
        document.getElementById('edStatsChars').textContent = t.length;
        document.getElementById('edStatsLines').textContent = t.split('\n').length;

        if (isPreviewOpen) {
          clearTimeout(window._previewTimer);
          window._previewTimer = setTimeout(updatePreview, 800);
        }
      });

      cmInstance.on('change', () => {
        if (!activeFilePath) return;
        const d = openDocs.get(activeFilePath);
        if (d && !d.dirty) {
          d.dirty = true;
          document.getElementById('edStatus').textContent = '未保存';
          renderDock();
        }
        const t = cmInstance.getValue();
        document.getElementById('edStatsChars').textContent = t.length;
        document.getElementById('edStatsLines').textContent = t.split('\n').length;

        if (isPreviewOpen) {
          clearTimeout(window._previewTimer);
          window._previewTimer = setTimeout(updatePreview, 800);
        }
      });

      // 【新增这两行，获取 CodeMirror 的 DOM】
      const cmWrapper = cmInstance.getWrapperElement();
      
      cmWrapper.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      });

      cmWrapper.addEventListener('drop', (e) => {
        e.preventDefault();
        const code = e.dataTransfer.getData('text/plain');
        if (!code) return;

        const coords = cmInstance.coordsChar({ left: e.clientX, top: e.clientY });
        cmInstance.replaceRange(code + '\n', { line: coords.line, ch: 0 });
        
        cmInstance.focus();
        cmInstance.setCursor({ line: coords.line + 1, ch: 0 });
      });

      iframeEl = document.createElement('iframe');
      iframeEl.className = 'page-source-edit-iframe';
      iframeEl.setAttribute('sandbox', 'allow-scripts');

      bindUI();

      // 监听在 CodeMirror 中的放下事件
      cmWrapper.addEventListener('drop', (e) => {
        e.preventDefault();
        const code = e.dataTransfer.getData('text/plain');
        if (!code) return;

        // 核心：根据鼠标坐标找到对应的行和列
        const coords = cmInstance.coordsChar({ left: e.clientX, top: e.clientY });
        
        // 将代码插入到对应的行首，并自动换行
        cmInstance.replaceRange(code + '\n', { line: coords.line, ch: 0 });
        
        // 插入后把光标聚焦到编辑器，并移到代码下一行
        cmInstance.focus();
        cmInstance.setCursor({ line: coords.line + 1, ch: 0 });
      });

      // 如果 URL 带了文件，就打开；否则展示空白
      if (!isBlankMode) {
        await openFile(initPath);
      } else {
        layoutState = { type: 'panel', activeId: 'editor', tabs: ['editor'] };
        renderDock();
      }
      
      document.getElementById('edStatus').textContent = '已就绪';
    } catch (e) {
      document.getElementById('edStatus').textContent = '加载失败';
      console.error(e);
    }
  }

  // ==========================================
  // 核心：文件打开与切换逻辑
  // ==========================================
  async function openFile(path) {
    if (!path) return;
    path = path.replace(/^\//, '');

    // 如果已经打开过这个文件
    if (openDocs.has(path)) {
      switchToFile(path);
      return;
    }

    // 拉取新文件内容
    document.getElementById('edStatus').textContent = '加载中…';
    try {
      const res = await fetch('/api/page-content?path=' + encodeURIComponent(path) + '&_t=' + Date.now());
      if (!res.ok) throw new Error('获取失败');
      const data = await res.json();
      
      cachedSkeletons[path] = data.content;

      const cu = window.fw.getCurrentUser ? window.fw.getCurrentUser() : null;
      const showFrame = cu ? cu.show_frame !== false : true;

      let initialContent = '';
      if (showFrame) {
        initialContent = data.content;
      } else {
        // 局部提取逻辑...
        const parts = [];
        const indent = (txt, sp) => (txt || '').trim().split('\n').map(l => l ? ' '.repeat(sp) + l : '').join('\n');
        if (data.hasStyleBoundary) parts.push('<!-- STYLE_START -->\n' + indent(data.style, 2) + '\n<!-- STYLE_END -->');
        if (data.hasEditBoundary) parts.push('<!-- EDIT_START -->\n' + indent(data.editable, 2) + '\n<!-- EDIT_END -->');
        if (data.hasScriptBoundary) parts.push('<!-- SCRIPT_START -->\n' + indent(data.script, 2) + '\n<!-- SCRIPT_END -->');
        initialContent = parts.length > 0 ? parts.join('\n\n') : data.content;
      }

      // 创建一个新的 Doc 并存入字典
      const doc = window.CodeMirror.Doc(initialContent, 'htmlmixed');
      openDocs.set(path, { doc: doc, dirty: false });

      switchToFile(path);
    } catch (e) {
      fw.ui.alert('打开文件失败：' + e.message, { type: 'error' });
      document.getElementById('edStatus').textContent = '加载失败';
    }
  }

  function switchToFile(path) {
    activeFilePath = path;
    const fileData = openDocs.get(path);
    if (!fileData) return;

    // 核心：替换 CodeMirror 的文档，完美保留各自的撤销历史
    if (cmInstance.getDoc() !== fileData.doc) {
      cmInstance.swapDoc(fileData.doc);
    }

    // 调整布局状态，确保编辑器 Tab 可见
    if (layoutState.type === 'panel') {
      layoutState = { type: 'panel', activeId: 'editor', tabs: ['editor'] };
    } else {
      const editorNode = findNodeByTab(layoutState, 'editor');
      if (editorNode) {
        editorNode.activeId = 'editor';
        editorNode.tabs = ['editor']; // 编辑器面板永远只展示当前激活文件
      }
    }

    renderDock();
    document.getElementById('edStatus').textContent = fileData.dirty ? '未保存' : '已加载';
    
    // 更新左侧高亮
    document.querySelectorAll('.ed-draft-item').forEach(el => {
      el.classList.toggle('active', el.dataset.path === path);
    });

    setTimeout(() => { if (cmInstance) cmInstance.refresh(); }, 50);
  }

  // ==========================================
  // 预览逻辑
  // ==========================================
  function updatePreview() {
    if (!iframeEl || !cmInstance || !activeFilePath) return;
    const text = cmInstance.getValue();
    const skeleton = cachedSkeletons[activeFilePath];
    let html = '';

    if (text.indexOf('<!DOCTYPE') === 0 || text.indexOf('<html') !== -1) {
      html = text;
    } else if (skeleton) {
      html = skeleton;
      const extract = (s, e) => {
        const a = text.indexOf(s), b = text.indexOf(e);
        return (a !== -1 && b !== -1) ? text.slice(a + s.length, b) : null;
      };
      const replaceSec = (h, s, e, content) => {
        const a = h.indexOf(s), b = h.indexOf(e);
        return (a !== -1 && b !== -1) ? h.slice(0, a + s.length) + '\n' + content + '\n' + h.slice(b) : h;
      };
      const st = extract('<!-- STYLE_START -->', '<!-- STYLE_END -->');
      const ed = extract('<!-- EDIT_START -->', '<!-- EDIT_END -->');
      const sc = extract('<!-- SCRIPT_START -->', '<!-- SCRIPT_END -->');
      if (st !== null) html = replaceSec(html, '<!-- STYLE_START -->', '<!-- STYLE_END -->', st);
      if (ed !== null) html = replaceSec(html, '<!-- EDIT_START -->', '<!-- EDIT_END -->', ed);
      if (sc !== null) html = replaceSec(html, '<!-- SCRIPT_START -->', '<!-- SCRIPT_END -->', sc);
    } else {
      html = text;
    }

    const injectHead = `<base href="${location.origin}/drafts/">`;
    html = html.replace('<head>', '<head>' + injectHead);
    const injectScript = `<script>document.addEventListener('click',e=>{const a=e.target.closest('a');if(a&&a.getAttribute('href')&&!a.getAttribute('href').startsWith('#')){e.preventDefault();}});<\/script>`;
    if (html.indexOf('</body>') !== -1) html = html.replace('</body>', injectScript + '</body>');
    else html += injectScript;

    iframeEl.srcdoc = html;
  }

  // ==========================================
  // 布局渲染与拖拽拆分
  // ==========================================
  function renderDock() {
    const root = document.getElementById('dockRoot');
    const newRoot = buildNodeDOM(layoutState);
    root.innerHTML = '';
    root.appendChild(newRoot);
    remountInstances();
  }

  function buildNodeDOM(node) {
    const container = document.createElement('div');
    if (node.type === 'panel') {
      container.className = 'dock-panel';
      const tabsBar = document.createElement('div');
      tabsBar.className = 'pseh-tabs-bar';
      
      node.tabs.forEach(tabId => {
        const tab = document.createElement('div');
        tab.className = 'pseh-tab' + (node.activeId === tabId ? ' active' : '');
        tab.draggable = true;
        
        let title, icon, isDirtyMark = '';
        if (tabId === 'editor') {
          title = activeFilePath ? activeFilePath.split('/').pop() : '未命名';
          icon = '📄';
          const d = openDocs.get(activeFilePath);
          if (d && d.dirty) isDirtyMark = ' ●';
        } else {
          title = '预览'; icon = '👁️';
        }

        // 只有非核心面板才允许关闭
        const closeBtnHtml = (tabId !== 'editor') ? `<span class="tab-close-btn" data-id="${tabId}" style="margin-left:8px;font-size:16px;line-height:1;opacity:0.6;cursor:pointer;">×</span>` : '';
        tab.innerHTML = `<span>${icon}</span><span>${title}${isDirtyMark}</span>${closeBtnHtml}`;
        
        // 绑定关闭事件
        const closeBtn = tab.querySelector('.tab-close-btn');
        if (closeBtn) {
          closeBtn.onclick = (e) => {
            e.stopPropagation();
            layoutState = removeTabFromTree(layoutState, tabId);
            if (!layoutState) layoutState = { type: 'panel', activeId: 'editor', tabs: ['editor'] };
            renderDock();
          };
        }
        
        tab.onclick = () => {
          if (node.activeId !== tabId) { node.activeId = tabId; renderDock(); }
        };

        tab.ondragstart = (e) => { e.dataTransfer.setData('text/plain', tabId); tab.style.opacity = '0.5'; };
        tab.ondragend = () => { tab.style.opacity = '1'; };
        tabsBar.appendChild(tab);
      });

      const content = document.createElement('div');
      content.className = 'dock-content';

      node.tabs.forEach(tabId => {
        const box = document.createElement('div');
        box.className = 'dock-tab-content';
        box.style.display = (node.activeId === tabId) ? 'flex' : 'none';
        box.style.width = '100%'; box.style.height = '100%';
        
        if (tabId === 'editor') { 
          cmBox = box; 
          cmBox.classList.add('page-source-edit-editor'); 
        } else if (tabId === 'preview') { 
          iframeBox = box; 
        } else if (tabId === 'components') {
          compBox = box;
        }
        content.appendChild(box);
      });

      container.appendChild(tabsBar);
      container.appendChild(content);
      setupDropZones(container, node);
    } else {
      container.className = `dock-split dock-split-${node.type}`;
      container.style.display = 'flex';
      container.style.flexDirection = node.type === 'row' ? 'row' : 'column';
      container.style.width = '100%'; container.style.height = '100%';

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

  // --- 拖拽停靠 ---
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
    panelEl.ondragleave = () => { const m = panelEl.querySelector('.dock-drop-mask'); if (m) m.remove(); };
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
    
    // 如果其中一方不允许合并，且试图拖入中心，则直接变为左右拆分
    if (pos === 'center' && (!dragCanMerge || !targetCanMerge)) {
      pos = 'right'; // 强制改为向右拆分
    }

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
          if (pos === 'left' || pos === 'top') newSplit.children = [newPanel, tree];
          else newSplit.children = [tree, newPanel];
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
      document.body.classList.add('is-resizing');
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
      document.body.classList.remove('is-resizing');
      if (cmInstance) cmInstance.refresh();
    };
  }

  function remountInstances() {
    if (cmBox && cmInstance) { cmBox.innerHTML = ''; cmBox.appendChild(cmInstance.getWrapperElement()); }
    if (iframeBox && iframeEl) { iframeBox.innerHTML = ''; iframeBox.appendChild(iframeEl); }
    
    if (compBox) {
      if (!compIframeEl) {
        compIframeEl = document.createElement('iframe');
        // 注意路径，如果在独立域名下，这里用绝对路径 /components.html 也可以，但请确保路径正确
        compIframeEl.src = '/editor/components.html'; 
        compIframeEl.style.width = '100%'; 
        compIframeEl.style.height = '100%'; 
        compIframeEl.style.border = 'none';
      }
      compBox.innerHTML = '';
      compBox.appendChild(compIframeEl);
    }

    setTimeout(() => { if (cmInstance) cmInstance.refresh(); }, 50);
  }

  // ==========================================
  // 侧边栏与 UI
  // ==========================================
  async function loadDraftList() {
    const listEl = document.getElementById('edDraftList');
    try {
      if (window.fw && window.fw.rolesReady) await window.fw.rolesReady;
      const cu = window.fw.getCurrentUser ? window.fw.getCurrentUser() : null;
      if (!cu) return listEl.innerHTML = '<div style="padding:10px;color:#888;font-size:13px;">未登录</div>';
      
      const r = await fetch('/api/drafts', { credentials: 'same-origin' });
      const drafts = await r.json();
      const my = drafts.filter(d => d.authorId === cu.id);
      listEl.innerHTML = `
        <div class="ed-folder"><span class="ed-chevron expanded">▶</span>drafts</div>
        ${my.map(d => {
          const name = d.path.replace('drafts/', '').replace('.html', '');
          return `<a href="javascript:void(0)" data-path="${d.path}" class="ed-draft-item is-child">${name}</a>`;
        }).join('')}
      `;

      // 拦截点击，改为在内部打开
      listEl.querySelectorAll('.ed-draft-item').forEach(a => {
        a.onclick = () => {
          openFile(a.dataset.path);
        };
      });
    } catch (e) {}
  }

  function bindUI() {
    // 1. 菜单点击展开/收起
    document.querySelectorAll('.pseh-menu-item > span').forEach(span => {
      span.onclick = (e) => {
        e.stopPropagation();
        const p = span.parentNode;
        const is = p.classList.contains('open');
        document.querySelectorAll('.pseh-menu-item').forEach(el => el.classList.remove('open'));
        if (!is) p.classList.add('open');
      };
    });
    // 点击其他地方关闭菜单
    document.addEventListener('click', () => {
      document.querySelectorAll('.pseh-menu-item').forEach(el => el.classList.remove('open'));
    });

    // 2. 绑定菜单事件
    document.getElementById('menuSave').onclick = save;
    document.getElementById('menuClose').onclick = () => window.location.href = '/sandbox/';
    
    // 切换分屏预览
    document.getElementById('menuPreview').onclick = () => {
      isPreviewOpen = !isPreviewOpen;
      if (isPreviewOpen) {
        layoutState = {
          type: 'column',
          sizes: [50, 50],
          children: [
            { type: 'panel', activeId: 'preview', tabs: ['preview'] },
            { type: 'panel', activeId: 'editor', tabs: ['editor'] }
          ]
        };
        updatePreview();
      } else {
        layoutState = removeTabFromTree(layoutState, 'preview');
        if (!layoutState) layoutState = { type: 'panel', activeId: 'editor', tabs: ['editor'] };
      }
      renderDock();
    };

    // 展开/收起右侧组件库
    document.getElementById('menuComponents').onclick = () => {
      // 检查是否已经在布局树里
      const existingNode = findNodeByTab(layoutState, 'components');
      if (existingNode) {
        existingNode.activeId = 'components';
        renderDock();
        return;
      }
      
      // 没有的话，默认把它放在最右侧（拆出一个新的 row 节点）
      if (layoutState.type === 'panel') {
         layoutState = {
           type: 'row',
           sizes: [70, 30],
           children: [
             layoutState,
             { type: 'panel', activeId: 'components', tabs: ['components'] }
           ]
         };
      } else if (layoutState.type === 'row') {
         layoutState.children.push({ type: 'panel', activeId: 'components', tabs: ['components'] });
         layoutState.sizes = layoutState.children.map(() => 100 / layoutState.children.length);
      } else {
         // 如果是上下分屏等复杂情况，简单粗暴地重构
         layoutState = {
           type: 'row',
           sizes: [70, 30],
           children: [
             layoutState,
             { type: 'panel', activeId: 'components', tabs: ['components'] }
           ]
         };
      }
      renderDock();
    };

    // 3. 监听 iframe 发来的插入指令
    window.addEventListener('message', (e) => {
      // 为了安全，可以判断一下来源，这里为了方便直接接收
      if (e.data && e.data.type === 'INSERT_CODE') {
        if (!cmInstance) return;
        const cursor = cmInstance.getCursor();
        // 插入代码并换行
        cmInstance.replaceRange(e.data.code + '\n', cursor);
        cmInstance.focus();
      }
    });

    // 4. 防丢失拦截
    window.addEventListener('beforeunload', (e) => {
      // 遍历所有打开的文件，只要有一个没保存，就弹窗拦截
      let hasDirtyFile = false;
      openDocs.forEach(d => {
        if (d.dirty) hasDirtyFile = true;
      });
      if (hasDirtyFile) e.preventDefault();
    });
  }

  async function save() {
    if (!cmInstance || !activeFilePath) return;
    const text = cmInstance.getValue();
    document.getElementById('edStatus').textContent = '保存中…';
    try {
      const r = await fetch('/api/page-content', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: activeFilePath, content: text })
      });
      if (r.ok) {
        const d = openDocs.get(activeFilePath);
        if (d) d.dirty = false;
        document.getElementById('edStatus').textContent = '已保存';
        renderDock(); // 去掉 Tab 上的脏点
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
      '/js/vendor/codemirror/codemirror.min.js', '/js/vendor/codemirror/xml.min.js', 
      '/js/vendor/codemirror/javascript.min.js', '/js/vendor/codemirror/css.min.js', 
      '/js/vendor/codemirror/htmlmixed.min.js'
    ];
    for (const src of scripts) {
      await new Promise(r => { const s = document.createElement('script'); s.src = src; s.onload = r; document.head.appendChild(s); });
    }
  }
})();