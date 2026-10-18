// ============================================================
// 独立源码编辑器 - 支持多 Tab 合并与自由拖拽分屏
// ============================================================

(function () {
  'use strict';

  const urlParams = new URLSearchParams(location.search);
  const pagePath = (urlParams.get('path') || '').trim().replace(/^\//, '');
  const isBlankMode = !pagePath;

  const app = document.getElementById('editorApp');
  if (!app) return;
  document.body.classList.add('editor-page');

  // 实例缓存 (确保 DOM 重绘时实例不丢失)
  let cmInstance = null;
  let iframeEl = null;
  let cmBox = null;
  let iframeBox = null;

  // 面板注册表
  const PANEL_REGISTRY = {
    editor: { title: pagePath.split('/').pop() || '未命名', icon: '📄' },
    preview: { title: '预览', icon: '👁️' }
  };

  // 布局树状态：支持 panel 内部有多个 tabs
  let layoutState = {
    type: 'row', // 左右分屏
    sizes: [50, 50],
    children: [
      { type: 'panel', activeId: 'preview', tabs: ['preview'] },
      { type: 'panel', activeId: 'editor', tabs: ['editor'] }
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
          <span class="page-source-edit-title" style="display: flex; align-items: center; gap: 8px;">
            <span class="inline-smile"><span class="eq">=</span><span class="paren">)</span></span> Face's World 编辑器
          </span>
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
              <button class="pseh-menu-btn" id="menuPreview">切换分屏预览</button>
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
      
      // 默认只显示编辑器
      layoutState = { type: 'panel', activeId: 'editor', tabs: ['editor'] };
      renderDock();
      
      document.getElementById('edStatus').textContent = '已加载';
    } catch (e) {
      document.getElementById('edStatus').textContent = '加载失败';
      console.error(e);
    }
  }

  // 生成完整的预览 HTML
  function updatePreview() {
    if (!iframeEl || !cmInstance) return;
    const text = cmInstance.getValue();
    let html = '';

    // 如果编辑器里已经是完整的 HTML（比如开启了框架显示）
    if (text.indexOf('<!DOCTYPE') === 0 || text.indexOf('<html') !== -1) {
      html = text;
    } 
    // 如果只是局部片段，且有原始骨架（消耗 cachedSkeleton）
    else if (cachedSkeleton) {
      html = cachedSkeleton;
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

    // 注入 base 让相对路径生效，并拦截点击
    const injectHead = `<base href="${location.origin}/drafts/">`;
    html = html.replace('<head>', '<head>' + injectHead);
    const injectScript = `<script>document.addEventListener('click',e=>{const a=e.target.closest('a');if(a&&a.getAttribute('href')&&!a.getAttribute('href').startsWith('#')){e.preventDefault();}});<\/script>`;
    if (html.indexOf('</body>') !== -1) html = html.replace('</body>', injectScript + '</body>');
    else html += injectScript;

    iframeEl.srcdoc = html;
  }

  // ==========================================
  // 核心：DOM 拆分与拖拽停靠逻辑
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

      // 1. 渲染 Tab 栏
      const tabsBar = document.createElement('div');
      tabsBar.className = 'pseh-tabs-bar';
      
      node.tabs.forEach(tabId => {
        const reg = PANEL_REGISTRY[tabId];
        const tab = document.createElement('div');
        tab.className = 'pseh-tab' + (node.activeId === tabId ? ' active' : '');
        tab.draggable = true;
        
        tab.innerHTML = `<span>${reg.icon}</span><span>${reg.title}</span>`;
        
        // 点击切换 Tab
        tab.onclick = () => {
          if (node.activeId !== tabId) {
            node.activeId = tabId;
            renderDock();
          }
        };

        // 拖拽逻辑
        tab.ondragstart = (e) => {
          e.dataTransfer.setData('text/plain', tabId);
          tab.style.opacity = '0.5';
        };
        tab.ondragend = () => { tab.style.opacity = '1'; };

        tabsBar.appendChild(tab);
      });

      // 2. 渲染内容区域
      const content = document.createElement('div');
      content.className = 'dock-content';

      node.tabs.forEach(tabId => {
        const box = document.createElement('div');
        box.className = 'dock-tab-content';
        box.style.display = (node.activeId === tabId) ? 'flex' : 'none';
        box.style.width = '100%';
        box.style.height = '100%';
        
        if (tabId === 'editor') {
          cmBox = box; // 记录引用
          cmBox.classList.add('page-source-edit-editor');
        } else if (tabId === 'preview') {
          iframeBox = box;
        }
        content.appendChild(box);
      });

      container.appendChild(tabsBar);
      container.appendChild(content);

      // 3. 拖拽放置区监听（四周分屏 & 中心合并）
      setupDropZones(container, node);

    } else {
      // 拆分容器
      container.className = `dock-split dock-split-${node.type}`;
      container.style.display = 'flex';
      container.style.flexDirection = node.type === 'row' ? 'row' : 'column';
      container.style.width = '100%';
      container.style.height = '100%';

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
      
      // 如果拖到自己身上，忽略
      if (panelNode.tabs.includes(draggedTabId) && panelNode.tabs.length === 1 && pos === 'center') return;

      applyDrop(draggedTabId, panelNode, pos);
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
    mask.style.left = pos === 'right' ? '50%' : '0';
    mask.style.top = pos === 'bottom' ? '50%' : '0';
    mask.style.width = (pos === 'left' || pos === 'right') ? '50%' : '100%';
    mask.style.height = (pos === 'top' || pos === 'bottom') ? '50%' : '100%';
  }

  // --- 树操作逻辑 ---
  
  // 从树中移除指定的 Tab，如果 Panel 空了，就移除整个节点
  function removeTabFromTree(tree, tabId) {
    if (tree.type === 'panel') {
      if (tree.tabs.includes(tabId)) {
        tree.tabs = tree.tabs.filter(t => t !== tabId);
        if (tree.tabs.length === 0) return null; // 节点被删除
        if (tree.activeId === tabId) tree.activeId = tree.tabs[0]; // 切换激活
      }
      return tree;
    } else if (tree.children) {
      const newChildren = [];
      for (const child of tree.children) {
        const res = removeTabFromTree(child, tabId);
        if (res) newChildren.push(res);
      }
      if (newChildren.length === 0) return null;
      
      // 如果拆分节点只剩一个子节点，把它提上来
      if (newChildren.length === 1) return newChildren[0];
      
      tree.children = newChildren;
      tree.sizes = tree.children.map(() => 100 / tree.children.length);
      return tree;
    }
    return tree;
  }

  function applyDrop(draggedTabId, targetNode, pos) {
    // 1. 先把拖拽的 Tab 从原位置拔出来
    layoutState = removeTabFromTree(layoutState, draggedTabId);
    if (!layoutState) { // 全空了，兜底
      layoutState = { type: 'panel', activeId: draggedTabId, tabs: [draggedTabId] };
      renderDock();
      return;
    }

    // 2. 处理中心合并
    if (pos === 'center') {
      // 注意：因为上面的移除操作，原本的 targetNode 引用可能已经失效，需要重新查找
      // 通过查找包含目标 Tabs 的特征来找，或者通过递归寻找。
      // 这里简单处理：直接重新找目标节点，因为这里只有单层或多层，可以直接找第一个 Panel 或者目标 panel
      
      function findPanelToMerge(tree, targetTabs) {
        if (tree.type === 'panel' && tree.tabs.some(t => targetTabs.includes(t))) return tree;
        if (tree.children) {
          for (const c of tree.children) {
            const res = findPanelToMerge(c, targetTabs);
            if (res) return res;
          }
        }
        return null;
      }
      
      const realTargetNode = findPanelToMerge(layoutState, targetNode.tabs);
      if (realTargetNode) {
        realTargetNode.tabs.push(draggedTabId);
        realTargetNode.activeId = draggedTabId;
      } else {
        // 找不到目标（目标被扬了），作为兜底，把 Tab 加给根面板
        if (layoutState.type === 'panel') {
          layoutState.tabs.push(draggedTabId);
          layoutState.activeId = draggedTabId;
        }
      }
    } 
    // 3. 处理四周分屏拆分
    else {
      const isRow = (pos === 'left' || pos === 'right');
      const newSplit = {
        type: isRow ? 'row' : 'column',
        sizes: [50, 50],
        children: []
      };
      
      const newPanel = { type: 'panel', activeId: draggedTabId, tabs: [draggedTabId] };
      
      // 重新查找目标
      function findAndReplace(tree) {
        if (tree.type === 'panel' && tree.tabs.some(t => targetNode.tabs.includes(t))) {
          return { node: tree, replaced: true };
        }
        if (tree.children) {
          for (let i = 0; i < tree.children.length; i++) {
            const res = findAndReplace(tree.children[i]);
            if (res.replaced) {
               if (pos === 'left' || pos === 'top') {
                  newSplit.children = [newPanel, res.node];
               } else {
                  newSplit.children = [res.node, newPanel];
               }
               tree.children[i] = newSplit;
               tree.sizes = tree.children.map(() => 100 / tree.children.length);
               return { node: tree, replaced: true };
            }
          }
        }
        return { node: tree, replaced: false };
      }

      const res = findAndReplace(layoutState);
      if (res.replaced) {
        layoutState = res.node;
      } else {
        // 如果找不到目标，直接作为新面板加到根节点
        if (layoutState.type === 'row' || layoutState.type === 'column') {
          layoutState.children.push(newPanel);
          layoutState.sizes = layoutState.children.map(() => 100 / layoutState.children.length);
        } else {
          layoutState = {
            type: isRow ? 'row' : 'column',
            sizes: [50, 50],
            children: [layoutState, newPanel]
          };
        }
      }
    }

    renderDock();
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
      cmBox.innerHTML = ''; // 清理
      cmBox.appendChild(cmInstance.getWrapperElement());
    }
    if (iframeBox && iframeEl) {
      iframeBox.innerHTML = '';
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

      // 如果预览开启了，实时防抖刷新
      if (isPreviewOpen) {
        clearTimeout(window._previewTimer);
        window._previewTimer = setTimeout(updatePreview, 800);
      }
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
          return `<a href="/sandbox/editor.html?path=${d.path}" class="ed-draft-item is-child ${active}">${name}</a>`;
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
      if (isPreviewOpen) {
        layoutState = {
          type: 'row',
          sizes: [50, 50],
          children: [
            { type: 'panel', activeId: 'preview', tabs: ['preview'] },
            { type: 'panel', activeId: 'editor', tabs: ['editor'] }
          ]
        };
        updatePreview(); // <-- 直接调用外层的 updatePreview 函数
      } else {
        // 关闭预览：直接删掉预览节点，只留编辑器
        layoutState = removeTabFromTree(layoutState, 'preview');
        if (!layoutState) layoutState = { type: 'panel', activeId: 'editor', tabs: ['editor'] };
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