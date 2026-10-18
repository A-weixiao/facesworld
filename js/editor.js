// ============================================================
// 独立源码编辑器 - 支持自由拖拽分屏 (Docking Layout)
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

  // 布局树状态
  let layoutState = {
    type: 'column', // 'row' (左右) 或 'column' (上下)
    sizes: [50, 50], // 尺寸百分比
    children: [
      { type: 'panel', id: 'preview', title: '预览', icon: '👁️' },
      { type: 'panel', id: 'editor', title: pagePath.split('/').pop() || '未命名', icon: '📄' }
    ]
  };
  let isPreviewOpen = false;
  let cachedSkeleton = '';
  let isDirty = false;

  // 初始 HTML 骨架
  app.innerHTML = `
    <div class="page-source-edit-panel">
      <div class="page-source-edit-header">
        <div class="pseh-left">
          <span class="page-source-edit-title">${fw.esc(pagePath.split('/').pop() || '未命名')}</span>
          <span class="page-source-edit-status" id="edStatus">正在加载…</span>
        </div>
        <div class="pseh-menu-bar">
          <div class="pseh-menu-item" data-menu="file">
            <span>文件</span>
            <div class="pseh-menu-dropdown">
              <button class="pseh-menu-btn" id="menuSave">保存</button>
              <button class="pseh-menu-btn danger" id="menuDelete">删除</button>
              <div class="pseh-menu-sep"></div>
              <button class="pseh-menu-btn" id="menuClose">关闭</button>
            </div>
          </div>
          <div class="pseh-menu-item" data-menu="view">
            <span>视图</span>
            <div class="pseh-menu-dropdown">
              <button class="pseh-menu-btn" id="menuPreview">切换分屏</button>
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
        
        <!-- 动态拖拽布局容器 -->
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
      
      // 加载文件内容
      if (!isBlankMode) {
        const res = await fetch('/api/page-content?path=' + encodeURIComponent(pagePath) + '&_t=' + Date.now());
        if (res.ok) {
          const data = await res.json();
          cachedSkeleton = data.content;
          cmInstance = createCM(data.content);
        }
      } else {
        cmInstance = createCM('<!-- 请从左侧资源管理器选择文件 -->');
      }
      
      iframeEl = document.createElement('iframe');
      iframeEl.className = 'page-source-edit-iframe';
      iframeEl.setAttribute('sandbox', 'allow-scripts');

      bindUI();
      renderDock();
      document.getElementById('edStatus').textContent = '已加载';
    } catch (e) {
      document.getElementById('edStatus').textContent = '加载失败';
      console.error(e);
    }
  }

  // ==========================================
  // 核心：DOM 拆分与拖拽停靠逻辑
  // ==========================================
  function renderDock() {
    const root = document.getElementById('dockRoot');
    // 使用虚拟 DOM 的思想，每次重新计算结构，避免直接操作节点引发 CodeMirror 丢失
    const newRoot = buildNodeDOM(layoutState);
    root.innerHTML = '';
    root.appendChild(newRoot);

    // 重新挂载实例，防止 iframe 和 CM 被销毁
    remountInstances();
  }

  function buildNodeDOM(node) {
    const container = document.createElement('div');
    
    if (node.type === 'panel') {
      container.className = 'dock-panel';
      container.dataset.panelId = node.id;

      // Tab 栏
      const tabsBar = document.createElement('div');
      tabsBar.className = 'pseh-tabs-bar';
      const tab = document.createElement('div');
      tab.className = 'pseh-tab active';
      tab.draggable = true;
      tab.innerHTML = `<span>${node.icon}</span><span>${node.title}</span>`;
      
      // 拖拽逻辑（Tab 是拖动把手）
      tab.ondragstart = (e) => {
        e.dataTransfer.setData('text/plain', node.id);
        tab.style.opacity = '0.5';
      };
      tab.ondragend = () => { tab.style.opacity = '1'; };
      
      tabsBar.appendChild(tab);

      // 内容容器
      const content = document.createElement('div');
      content.className = 'dock-content';
      if (node.id === 'editor') {
        cmBox = document.createElement('div');
        cmBox.className = 'page-source-edit-editor';
        content.appendChild(cmBox);
      } else {
        iframeBox = document.createElement('div');
        iframeBox.className = 'page-source-edit-preview';
        iframeBox.style.height = '100%';
        iframeBox.style.width = '100%';
        iframeBox.appendChild(iframeEl);
        content.appendChild(iframeBox);
      }

      container.appendChild(tabsBar);
      container.appendChild(content);

      // 拖拽放置区域（Dock 高亮）
      setupDropZones(container, node.id);

    } else {
      // 拆分容器 (row 或 column)
      container.className = `dock-split dock-split-${node.type}`;
      container.style.display = 'flex';
      container.style.flexDirection = node.type === 'row' ? 'row' : 'column';
      container.style.width = '100%';
      container.style.height = '100%';

      node.children.forEach((child, index) => {
        const childDOM = buildNodeDOM(child);
        childDOM.style.flex = `1 1 ${node.sizes[index]}%`;
        container.appendChild(childDOM);

        // 插入分隔条（如果后面还有节点）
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

  // 拖拽放置区 (左上右下中)
  function setupDropZones(panelEl, targetId) {
    panelEl.ondragover = (e) => {
      e.preventDefault();
      const rect = panelEl.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      const y = (e.clientY - rect.top) / rect.height;

      // 判断落点方向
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
      const draggedId = e.dataTransfer.getData('text/plain');
      const mask = panelEl.querySelector('.dock-drop-mask');
      const pos = mask ? mask.dataset.pos : 'center';
      if (mask) mask.remove();

      if (!draggedId || draggedId === targetId) return;

      // 修改布局树！
      applyDrop(draggedId, targetId, pos);
    };
  }

  function showDropMask(el, pos) {
    let mask = el.querySelector('.dock-drop-mask');
    if (!mask) {
      mask = document.createElement('div');
      mask.className = 'dock-drop-mask';
      el.appendChild(mask);
    }
    mask.dataset.pos = pos;
    // 根据方向高亮
    mask.style.left = pos === 'right' ? '50%' : '0';
    mask.style.top = pos === 'bottom' ? '50%' : '0';
    mask.style.width = (pos === 'left' || pos === 'right') ? '50%' : '100%';
    mask.style.height = (pos === 'top' || pos === 'bottom') ? '50%' : '100%';
  }

  // 递归查找并移除节点
  function removeNode(tree, id) {
    for (let i = 0; i < tree.children.length; i++) {
      if (tree.children[i].id === id) {
        tree.children.splice(i, 1);
        // 重新平衡尺寸
        tree.sizes = tree.children.map(() => 100 / tree.children.length);
        return tree;
      } else if (tree.children[i].children) {
        const res = removeNode(tree.children[i], id);
        if (res) return res;
      }
    }
    return null;
  }

  function findNode(tree, id) {
    if (tree.id === id) return tree;
    if (tree.children) {
      for (const child of tree.children) {
        const found = findNode(child, id);
        if (found) return found;
      }
    }
    return null;
  }

  function applyDrop(draggedId, targetId, pos) {
    const node = findNode(layoutState, draggedId);
    if (!node) return;

    // 暂时移除
    removeNode(layoutState, draggedId);

    // 如果根节点只剩一个，且未拆分，重置结构
    if (layoutState.children && layoutState.children.length === 0) {
      layoutState = node;
      renderDock();
      return;
    }

    // 在目标位置插入新结构
    const targetParent = findParent(layoutState, targetId);
    const targetNode = findNode(layoutState, targetId);
    if (!targetParent || !targetNode) return;

    const targetIndex = targetParent.children.indexOf(targetNode);
    
    if (pos === 'center') {
      // 合并（暂不支持复杂合并，直接替换）
      targetParent.children[targetIndex] = node;
    } else {
      // 边缘拆分：生成一个新的 split 节点，包含 dragged 和 target
      const isRow = (pos === 'left' || pos === 'right');
      const newSplit = {
        type: isRow ? 'row' : 'column',
        sizes: [50, 50],
        children: []
      };
      
      if (pos === 'left' || pos === 'top') {
        newSplit.children = [node, targetNode];
      } else {
        newSplit.children = [targetNode, node];
      }
      
      targetParent.children[targetIndex] = newSplit;
    }
    
    // 简化处理：重置所有 sizes
    layoutState.sizes = layoutState.children.map(() => 100 / layoutState.children.length);
    renderDock();
  }

  function findParent(tree, targetId) {
    if (!tree.children) return null;
    for (const child of tree.children) {
      if (child.id === targetId) return tree;
      const p = findParent(child, targetId);
      if (p) return p;
    }
    return null;
  }

  // 拖拽分割条
  function setupResizer(resizer, containerEl, index, node) {
    let startPos = 0, startSizes = [];
    resizer.onpointerdown = (e) => {
      e.preventDefault();
      resizer.setPointerCapture(e.pointerId);
      resizer.classList.add('active');
      startPos = node.type === 'row' ? e.clientX : e.clientY;
      startSizes = [...node.sizes];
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
        node.sizes[index] = s1;
        node.sizes[index + 1] = s2;
        containerEl.children[index * 2].style.flex = `1 1 ${s1}%`;
        containerEl.children[index * 2 + 2].style.flex = `1 1 ${s2}%`;
      }
    };

    resizer.onpointerup = (e) => {
      resizer.releasePointerCapture(e.pointerId);
      resizer.classList.remove('active');
      document.body.classList.remove('is-resizing');
      if (cmInstance) cmInstance.refresh();
    };
  }

  function remountInstances() {
    if (cmBox && cmInstance) {
      cmBox.appendChild(cmInstance.getWrapperElement());
    }
    if (iframeBox && iframeEl) {
      iframeBox.appendChild(iframeEl);
    }
    setTimeout(() => { if (cmInstance) cmInstance.refresh(); }, 50);
  }

  // ==========================================
  // 实用工具 / 网络逻辑
  // ==========================================
  function createCM(val) {
    const dummy = document.createElement('div');
    return window.CodeMirror(dummy, {
      value: val,
      mode: 'htmlmixed',
      lineNumbers: true,
      matchBrackets: true,
      styleActiveLine: true,
      tabSize: 2,
      extraKeys: { "Ctrl-S": () => { save(); return false; } }
    }).on('change', () => {
      isDirty = true;
      document.getElementById('edStatus').textContent = '未保存';
      const t = cmInstance.getValue();
      document.getElementById('edStatsChars').textContent = t.length;
      document.getElementById('edStatsLines').textContent = t.split('\n').length;
    });
  }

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
          const active = pagePath === d.path ? 'active' : '';
          // 跳转路径换成独立域名
          return `<a href="https://editor.facesworld.gn0.cc/?path=${d.path}" class="ed-draft-item is-child ${active}">${name}</a>`;
        }).join('')}
      `;
    } catch (e) {}
  }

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
      // 为了简单，点击切换预览时，重置布局为左右分屏或仅代码
      if (isPreviewOpen) {
        layoutState = {
          type: 'row',
          sizes: [50, 50],
          children: [
            { type: 'panel', id: 'preview', title: '预览', icon: '👁️' },
            { type: 'panel', id: 'editor', title: pagePath.split('/').pop() || '未命名', icon: '📄' }
          ]
        };
      } else {
        layoutState = { type: 'panel', id: 'editor', title: pagePath.split('/').pop() || '未命名', icon: '📄' };
      }
      renderDock();
    };

    window.addEventListener('beforeunload', (e) => {
      if (isDirty) e.preventDefault();
    });
  }

  async function save() {
    if (!cmInstance) return;
    const text = cmInstance.getValue();
    document.getElementById('edStatus').textContent = '保存中…';
    await fetch('/api/page-content', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: pagePath, content: text })
    });
    isDirty = false;
    document.getElementById('edStatus').textContent = '已保存';
    fw.ui.alert('保存成功', { type: 'success' });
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