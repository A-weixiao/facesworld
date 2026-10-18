// ============================================================
// 独立源码编辑器 (editor.js)
// 依赖：window.fw (core.js, account.js)
// 用于 /sandbox/editor.html 页面
// ============================================================

(function () {
  'use strict';

  // 1. 解析 URL 参数
  const urlParams = new URLSearchParams(location.search);
  let pagePath = (urlParams.get('path') || '').trim().replace(/^\//, '');
  const isBlankMode = !pagePath; // 标记是否为空白模式

  const app = document.getElementById('editorApp');
  if (!app) return;

  // 给 body 加上独立页面的 class (触发 common.css 里的布局)
  document.body.classList.add('editor-page');

  // 2. 注入编辑器骨架 HTML
  const panel = document.createElement('div');
  panel.className = 'page-source-edit-panel';
  panel.innerHTML = `
    <div class="page-source-edit-panel" style="position: fixed; top: 0; left: 0; right: 0; bottom: 0; z-index: 99999; display: flex; flex-direction: column; background: #1e1e1e; overflow: hidden; margin: 0; border: none;">
    <!-- 顶部：菜单栏（全宽） -->
    <div class="page-source-edit-header">
      <div class="pseh-left">
        <span class="page-source-edit-title" title="${fw.esc(pagePath)}">${fw.esc(pagePath.split('/').pop())}</span>
        <span class="page-source-edit-status" id="edStatus">已加载</span>
      </div>

      <div class="pseh-menu-bar">
        <div class="pseh-menu-item" data-menu="file">
          <span>文件</span>
          <div class="pseh-menu-dropdown">
            <button type="button" class="pseh-menu-btn" id="menuSave">保存</button>
            <button type="button" class="pseh-menu-btn danger" id="menuDelete">删除草稿/页面</button>
            <div class="pseh-menu-sep"></div>
            <button type="button" class="pseh-menu-btn" id="menuClose">关闭</button>
          </div>
        </div>
        <div class="pseh-menu-item" data-menu="view">
          <span>视图</span>
          <div class="pseh-menu-dropdown">
            <button type="button" class="pseh-menu-btn" id="menuPreview">切换分屏预览</button>
            <button type="button" class="pseh-menu-btn" id="menuShortcut">快捷键</button>
          </div>
        </div>
      </div>

      <div class="pseh-center">
        <input type="text" class="page-source-edit-summary" id="edSummary" placeholder="编辑摘要（可选）" maxlength="80" autocomplete="off">
      </div>
    </div>

    <!-- 中间主体工作区（左右分栏） -->
    <div class="ed-layout">
      <!-- 左侧资源管理器 -->
      <div class="ed-sidebar">
        <div class="ed-sidebar-header">
          <span>资源管理器</span>
        </div>
        <div class="ed-draft-list" id="edDraftList">
          <div style="padding: 10px; color: var(--text-muted); font-size: 0.85rem;">正在加载…</div>
        </div>
      </div>

      <!-- 右侧主区域 -->
      <div class="ed-main-wrapper">
        <!-- Tab 栏（在右侧主区域内部） -->
        <div class="pseh-tabs-bar" id="edTabsBar"></div>

        <!-- 预览恢复提示 -->
        <div class="page-source-edit-recovery" id="edRecovery" hidden>
          <span>发现未保存的本地内容（<span id="edRecoveryTime"></span>）</span>
          <div class="page-source-edit-recovery-actions">
            <button type="button" class="page-source-edit-btn" id="edRecoveryDiscard">忽略</button>
            <button type="button" class="page-source-edit-btn primary" id="edRecoveryRestore">恢复</button>
          </div>
        </div>

        <!-- 编辑与预览区 -->
        <div class="page-source-edit-body" id="edBody">
          <div class="page-source-edit-main" id="edMain" style="display: flex; flex-direction: column; width: 100%; height: 100%;">
            <div class="page-source-edit-preview" id="edPreviewBox" style="display: none; flex: none; height: 50%; border-bottom: 1px solid var(--border-light);">
              <iframe class="page-source-edit-iframe" id="edIframe" sandbox="allow-scripts" title="预览"></iframe>
            </div>
            <div class="pseh-resizer" id="edResizer" style="display: none;"></div>
            <div class="page-source-edit-editor" id="edEditor" style="flex: 1; min-height: 0;"></div>
          </div>
        </div>
      </div>
    </div>

    <!-- 底部状态栏：全宽 -->
    <div class="page-source-edit-stats vscode-statusbar" id="edStatusBar">
      <div class="vsb-left">
        <span class="vsb-item" title="总行数">行 <span id="edStatsLines">1</span></span>
        <span class="vsb-item" title="总字符数">字符 <span id="edStatsChars">0</span></span>
      </div>
      <div class="vsb-right">
        <span class="vsb-item page-source-edit-stats-autosave" id="edStatsAutosave"></span>
        <span class="vsb-item" id="edCursor" title="光标位置">行 1, 列 1</span>
        <span class="vsb-item" title="缩进大小">空格: <span id="edTabSize">2</span></span>
        <span class="vsb-item" title="文件编码">UTF-8</span>
        <span class="vsb-item" title="文件类型">HTML</span>
        <button type="button" class="page-source-edit-shortcut-btn" id="edShortcutBtn">⌨ 快捷键</button>
      </div>
    </div>

    <!-- 快捷键弹窗 -->
    <div class="shortcut-modal" id="edShortcutModal" tabindex="-1" hidden>
      <div class="shortcut-box">
        <div class="shortcut-header">
          <span>编辑器快捷键</span>
          <button type="button" class="shortcut-close" id="edShortcutClose">✕</button>
        </div>
        <div class="shortcut-body">
          <!-- 内容保持不变 -->
          <div class="shortcut-group">
            <div class="shortcut-title">基础编辑</div>
            <div class="shortcut-row"><span>保存草稿</span> <kbd>Ctrl</kbd> + <kbd>S</kbd></div>
            <div class="shortcut-row"><span>格式化代码</span> <kbd>Shift</kbd> + <kbd>Alt</kbd> + <kbd>F</kbd></div>
            <div class="shortcut-row"><span>注释/取消</span> <kbd>Ctrl</kbd> + <kbd>/</kbd></div>
            <div class="shortcut-row"><span>多光标选中</span> <kbd>Ctrl</kbd> + <kbd>D</kbd></div>
          </div>
          <div class="shortcut-group">
            <div class="shortcut-title">行操作</div>
            <div class="shortcut-row"><span>向上/下移动行</span> <kbd>Alt</kbd> + <kbd>↑</kbd> / <kbd>↓</kbd></div>
            <div class="shortcut-row"><span>向上/下复制行</span> <kbd>Shift</kbd> + <kbd>Alt</kbd> + <kbd>↑</kbd> / <kbd>↓</kbd></div>
            <div class="shortcut-row"><span>快速删除行</span> <kbd>Shift</kbd> + <kbd>Ctrl</kbd> + <kbd>K</kbd></div>
          </div>
        </div>
      </div>
    </div>
  `;
  app.appendChild(panel);

  // 3. 获取 DOM 元素
  const statusEl = document.getElementById('edStatus');
  const editorBox = document.getElementById('edEditor');
  const previewBox = document.getElementById('edPreviewBox');
  const previewFrame = document.getElementById('edIframe');
  const resizerEl = document.getElementById('edResizer');
  const tabsBar = document.getElementById('edTabsBar');
  
  // 状态栏元素
  const statsCharsEl = document.getElementById('edStatsChars');
  const statsLinesEl = document.getElementById('edStatsLines');
  const statsAutosaveEl = document.getElementById('edStatsAutosave');
  const tabSizeEl = document.getElementById('edTabSize');
  const cursorEl = document.getElementById('edCursor');

  // 弹窗元素
  const recoveryBox = document.getElementById('edRecovery');
  const recoveryTimeEl = document.getElementById('edRecoveryTime');
  
  // 4. 状态变量
  const AUTOSAVE_KEY = 'fw:autosave:' + pagePath;
  const AUTOSAVE_DEBOUNCE = 3000;
  
  let cm = null;
  let isDirty = false;
  let previewOpen = false;
  let cachedSkeleton = '';
  let pendingLocalContent = null;

  let statusTimer = null;
  let autosaveTimer = null;
  let lastForceSave = Date.now();
  let statsTimer = null;
  let previewTimer = null;
  let composing = false;

  const STYLE_START_MARK  = '<!-- STYLE_START -->';
  const STYLE_END_MARK    = '<!-- STYLE_END -->';
  const EDIT_START_MARK   = '<!-- EDIT_START -->';
  const EDIT_END_MARK     = '<!-- EDIT_END -->';
  const SCRIPT_START_MARK = '<!-- SCRIPT_START -->';
  const SCRIPT_END_MARK   = '<!-- SCRIPT_END -->';

  // 5. 初始化流程
  init();

  async function init() {
    // 等待账号模块（rolesReady）加载完毕
    if (fw.rolesReady) {
      await fw.rolesReady.catch(() => {});
    }

    // 现在可以安全获取当前用户了
    const cu = fw.getCurrentUser && fw.getCurrentUser();
    const tabSize = (cu && cu.tab_size) || 2;
    if (tabSizeEl) tabSizeEl.textContent = tabSize;

    // 绑定菜单和 UI 交互
    bindUI();
    bindMenus();
    
    // 加载左侧草稿列表
    loadDraftList(); 

    // 加载 CodeMirror
    statusEl.textContent = '正在加载…';
    
    try {
      await loadCodeMirror();
      
      if (isBlankMode) {
        // 空白模式：不加载文件，直接初始化空编辑器
        statusEl.textContent = '未选择文件';
        document.querySelector('.page-source-edit-title').textContent = '未命名';
        initCodeMirror('<!-- 请从左侧资源管理器选择文件，或返回沙盒站新建草稿 -->');
      } else {
        // 正常模式：加载文件
        await loadContent();
        statusEl.textContent = '已加载';
      }
    } catch (e) {
      statusEl.textContent = '加载失败';
      fw.ui.alert('初始化失败：' + e.message, { type: 'error' });
    }
  }

  // ==========================================
  // 左侧资源管理器：加载草稿列表
  // ==========================================
  async function loadDraftList() {
    const listEl = document.getElementById('edDraftList');
    if (!listEl) return;

    try {
      const cu = fw.getCurrentUser && fw.getCurrentUser();
      if (!cu) {
        listEl.innerHTML = '<div style="padding: 10px 16px; color: var(--text-muted); font-size: 0.8rem;">请先登录</div>';
        return;
      }

      const res = await fetch('/api/drafts', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('获取列表失败');
      
      const drafts = await res.json();
      const myDrafts = drafts.filter(d => d.authorId === cu.id);

      // 1. 构建树形结构
      const tree = [];
      const partRegex = /^(.*?)-part(\d+)\.html?$/i;

      myDrafts.forEach(d => {
        const name = String(d.path).replace(/^drafts\//, '');
        const match = name.match(partRegex);
        if (match) {
          const baseName = match[1];
          let parent = tree.find(t => t.baseName === baseName);
          if (!parent) {
            // 父级不存在（可能没建主页面直接建了迭代）
            parent = { baseName, path: 'drafts/' + baseName + '.html', title: baseName, isVirtual: true, children: [] };
            tree.push(parent);
          }
          parent.children.push(d);
        } else {
          let parent = tree.find(t => t.baseName === name.replace(/\.html?$/i, ''));
          if (!parent) {
            parent = { ...d, baseName: name.replace(/\.html?$/i, ''), children: [] };
            tree.push(parent);
          } else {
            Object.assign(parent, d);
          }
        }
      });

      // 按照日期或名称排序
      tree.sort((a, b) => a.baseName.localeCompare(b.baseName));
      tree.forEach(t => t.children.sort((a, b) => a.path.localeCompare(b.path)));

      // 2. 渲染 HTML
      const chevronSvg = `<svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2" fill="none"><polyline points="9 18 15 12 9 6"></polyline></svg>`;
      const htmlSvg = `<svg class="file-icon" viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>`;

      let html = `
        <div class="ed-folder" id="edRootFolder">
          <div class="ed-chevron expanded">${chevronSvg}</div>
          ${folderSvg}
          <span>drafts</span>
        </div>
        <div class="ed-children expanded" id="edRootChildren">
      `;

      if (tree.length === 0) {
        html += '<div style="padding: 4px 8px 4px 32px; color: var(--text-muted); font-size: 0.8rem; font-style: italic;">暂无文件</div>';
      } else {
        tree.forEach(node => {
          const hasChildren = node.children.length > 0;
          const isActive = pagePath === node.path ? ' active' : '';
          const isVirtual = node.isVirtual ? ' data-virtual="1"' : '';
          const displayName = node.baseName;

          html += `
            <div class="ed-draft-item ed-parent-file${isActive}" data-path="${node.path}"${isVirtual}>
              <div class="ed-chevron ${hasChildren ? 'expanded' : 'hidden-chevron'}">${chevronSvg}</div>
              ${htmlSvg}
              <span>${fw.esc(displayName)}</span>
            </div>
          `;

          if (hasChildren) {
            html += `<div class="ed-children expanded">`;
            node.children.forEach(child => {
              const childActive = pagePath === child.path ? ' active' : '';
              const childName = String(child.path).replace(/^drafts\//, '').replace(/\.html?$/i, '');
              html += `
                <div class="ed-draft-item is-child${childActive}" data-path="${child.path}">
                  ${htmlSvg}
                  <span>${fw.esc(childName)}</span>
                </div>
              `;
            });
            html += `</div>`;
          }
        });
      }

      html += `</div>`;
      listEl.innerHTML = html;

      // 3. 绑定事件
      bindTreeEvents(listEl);

    } catch (e) {
      listEl.innerHTML = `<div style="padding: 10px 16px; color: #e05050; font-size: 0.8rem;">加载失败: ${e.message}</div>`;
    }
  }

  // 公共 SVG
  const folderSvg = `<svg class="folder-icon" viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>`;

  // 绑定树形结构的事件
  function bindTreeEvents(container) {
    // 1. 展开/收起文件夹
    const rootFolder = document.getElementById('edRootFolder');
    const rootChildren = document.getElementById('edRootChildren');
    if (rootFolder && rootChildren) {
      rootFolder.addEventListener('click', (e) => {
        e.stopPropagation();
        const chevron = rootFolder.querySelector('.ed-chevron');
        const isExpanded = rootChildren.classList.toggle('expanded');
        chevron.classList.toggle('expanded', isExpanded);
      });
    }

    // 2. 文件点击跳转 & 展开子级
    container.querySelectorAll('.ed-parent-file').forEach(el => {
      el.addEventListener('click', (e) => {
        const chevron = el.querySelector('.ed-chevron');
        const children = el.nextElementSibling;

        if (children && children.classList.contains('ed-children')) {
          e.stopPropagation();
          const isExpanded = children.classList.toggle('expanded');
          chevron.classList.toggle('expanded', isExpanded);
        } else if (el.dataset.virtual !== '1') {
          window.location.href = `/sandbox/editor.html?path=${encodeURIComponent(el.dataset.path)}`;
        }
      });
    });

    container.querySelectorAll('.ed-draft-item.is-child').forEach(el => {
      el.addEventListener('click', () => {
        window.location.href = `/sandbox/editor.html?path=${encodeURIComponent(el.dataset.path)}`;
      });
    });

    // 3. 绑定右键菜单
    container.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const target = e.target.closest('.ed-draft-item') || e.target.closest('.ed-folder');
      if (!target) return;

      let type = 'root';
      let path = '';
      let isVirtual = false;
      
      if (target.id === 'edRootFolder') {
        type = 'folder';
      } else if (target.classList.contains('ed-parent-file')) {
        type = 'parent';
        path = target.dataset.path;
        isVirtual = target.dataset.virtual === '1';
      } else if (target.classList.contains('is-child')) {
        type = 'child';
        path = target.dataset.path;
      }

      showContextMenu(e.clientX, e.clientY, type, path, isVirtual);
    });
  }

  // 右键菜单逻辑
  let contextMenuEl = null;

  function showContextMenu(x, y, type, path, isVirtual) {
    if (!contextMenuEl) {
      contextMenuEl = document.createElement('div');
      contextMenuEl.className = 'ed-context-menu';
      document.body.appendChild(contextMenuEl);
      document.addEventListener('click', () => contextMenuEl.classList.remove('open'));
    }

    let html = '';
    if (type === 'folder') {
      html += `<div class="ed-context-item" data-action="new-draft">📄 新建草稿</div>`;
    } else if (type === 'parent') {
      if (!isVirtual) html += `<div class="ed-context-item" data-action="edit">✏️ 打开编辑</div>`;
      html += `<div class="ed-context-item" data-action="new-part">📑 新建迭代</div>`;
      if (!isVirtual) {
        html += `<div class="ed-context-sep"></div>`;
        html += `<div class="ed-context-item" data-action="rename">✏️ 重命名</div>`;
        html += `<div class="ed-context-item danger" data-action="delete">🗑️ 删除</div>`;
      }
    } else if (type === 'child') {
      html += `<div class="ed-context-item" data-action="edit">✏️ 打开编辑</div>`;
      html += `<div class="ed-context-sep"></div>`;
      html += `<div class="ed-context-item danger" data-action="delete">🗑️ 删除</div>`;
    }

    contextMenuEl.innerHTML = html;
    
    // 防止超出屏幕
    const menuWidth = 160;
    const menuHeight = contextMenuEl.offsetHeight || 150;
    if (x + menuWidth > window.innerWidth) x -= menuWidth;
    if (y + menuHeight > window.innerHeight) y -= menuHeight;

    contextMenuEl.style.left = x + 'px';
    contextMenuEl.style.top = y + 'px';
    contextMenuEl.classList.add('open');

    // 绑定点击事件
    contextMenuEl.querySelectorAll('.ed-context-item').forEach(item => {
      item.onclick = async () => {
        contextMenuEl.classList.remove('open');
        const action = item.dataset.action;
        
        if (action === 'edit') {
          window.location.href = `/sandbox/editor.html?path=${encodeURIComponent(path)}`;
        } else if (action === 'new-draft') {
          await handleCreateDraft('drafts/');
        } else if (action === 'new-part') {
          await handleCreateDraft(path);
        } else if (action === 'delete') {
          await handleDeleteDraft(path);
        } else if (action === 'rename') {
          await handleRenameDraft(path);
        }
      };
    });
  }

  // 功能：新建草稿/迭代
  async function handleCreateDraft(basePath) {
    const isPart = basePath.endsWith('.html');
    let defaultName = '';
    
    if (isPart) {
      // 迭代模式：寻找下一个序号
      const baseName = basePath.replace(/^drafts\//, '').replace(/\.html?$/i, '');
      const listEl = document.getElementById('edDraftList');
      let maxPart = 1;
      listEl.querySelectorAll('.ed-draft-item.is-child').forEach(el => {
        const match = el.dataset.path.match(/-part(\d+)\.html$/);
        if (match) maxPart = Math.max(maxPart, parseInt(match[1], 10));
      });
      defaultName = baseName + '-part' + (maxPart + 1);
    }

    const name = await fw.ui.prompt(isPart ? '输入迭代名称（不含 .html）：' : '输入草稿文件名（不含 .html）：', {
      placeholder: isPart ? defaultName : 'my-new-page',
      defaultValue: defaultName
    });
    if (!name) return;

    const fileName = name.trim().replace(/\.html?$/i, '');
    
    // 调后端创建
    const r = await fetch('/api/drafts', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'page',
        fileName: fileName,
        title: fileName,
        tags: []
      })
    });
    const data = await r.json();
    if (r.ok) {
      window.location.href = `/sandbox/editor.html?path=${encodeURIComponent('drafts/' + fileName + '.html')}`;
    } else {
      fw.ui.alert('创建失败：' + (data.error || '未知错误'), { type: 'error' });
    }
  }

  // 功能：删除
  async function handleDeleteDraft(path) {
    const ok = await fw.ui.confirm(`确定删除「${path}」吗？此操作不可撤销。`, { type: 'danger' });
    if (!ok) return;

    const r = await fetch('/api/delete-page', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: path })
    });
    const data = await r.json();
    if (r.ok) {
      loadDraftList(); // 刷新列表
    } else {
      fw.ui.alert('删除失败：' + (data.error || '未知错误'), { type: 'error' });
    }
  }

  // 功能：重命名
  async function handleRenameDraft(path) {
    const oldName = path.replace(/^drafts\//, '').replace(/\.html?$/i, '');
    const newName = await fw.ui.prompt('输入新文件名（不含 .html）：', { defaultValue: oldName });
    if (!newName || newName === oldName) return;

    const r = await fetch('/api/rename-draft', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: path, title: newName })
    });
    const data = await r.json();
    if (r.ok) {
      loadDraftList();
    } else {
      fw.ui.alert('重命名失败：' + (data.error || '未知错误'), { type: 'error' });
    }
  }

  // 6. 加载内容与初始化编辑器
  async function loadContent() {
    const fetchUrl = '/api/page-content?path=' + encodeURIComponent(pagePath);
    const res = await fetch(fetchUrl, { credentials: 'same-origin' });
    
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || '无法获取文件内容');
    }

    const data = await res.json();
    cachedSkeleton = data.content;

    const cu = fw.getCurrentUser && fw.getCurrentUser();
    const showFrame = !cu || cu.show_frame !== false;

    let initialContent = '';
    if (showFrame) {
      initialContent = data.content;
    } else {
      const parts = [];
      if (data.hasStyleBoundary) {
        parts.push(STYLE_START_MARK);
        parts.push(indentText((data.style || '').trim(), 2));
        parts.push(STYLE_END_MARK);
      }
      if (data.hasEditBoundary) {
        parts.push(EDIT_START_MARK);
        parts.push(indentText((data.editable || '').trim(), 2));
        parts.push(EDIT_END_MARK);
      }
      if (data.hasScriptBoundary) {
        parts.push(SCRIPT_START_MARK);
        parts.push(indentText((data.script || '').trim(), 2));
        parts.push(SCRIPT_END_MARK);
      }
      initialContent = parts.join('\n\n');
    }

    initCodeMirror(initialContent);

    // 检查本地恢复
    const local = readLocal();
    if (local && local.content !== initialContent) {
      pendingLocalContent = local;
      recoveryTimeEl.textContent = formatTs(local.ts);
      recoveryBox.hidden = false;
    } else if (local) {
      clearLocal();
    }

    updateStats();
    // 确保 CM 渲染尺寸正确
    setTimeout(() => { if (cm) cm.refresh(); }, 100);
    setTimeout(() => { if (cm) cm.refresh(); }, 500);
  }

  function indentText(text, spaces) {
    if (!text) return '';
    const pad = ' '.repeat(spaces);
    return text.split('\n').map(line => line.trim() ? pad + line : '').join('\n');
  }

  // 7. 初始化 CodeMirror
  function initCodeMirror(initialContent) {
    if (!window.CodeMirror) {
      editorBox.innerHTML = '<div style="padding:20px;color:red;">编辑器组件加载失败，请刷新重试。</div>';
      return;
    }
    
    editorBox.innerHTML = '';
    const cu = fw.getCurrentUser && fw.getCurrentUser();
    const tabSize = (cu && cu.tab_size) || 2;

    cm = window.CodeMirror(editorBox, {
      value: initialContent,
      mode: 'htmlmixed',
      lineNumbers: true,
      matchBrackets: true,
      matchTags: { bothTags: true },
      autoCloseTags: true,
      autoCloseBrackets: true,
      foldGutter: true,
      gutters: ["CodeMirror-linenumbers", "CodeMirror-foldgutter"],
      indentUnit: tabSize,
      tabSize: tabSize,
      indentWithTabs: false,
      lineWrapping: false,
      styleActiveLine: true,
      highlightSelectionMatches: { minChars: 2, wordsOnly: false },
      showTrailingSpace: true,
      scrollPastEnd: 0.5,
      extraKeys: {
        "Ctrl-Space": "autocomplete",
        "Ctrl-F": "findPersistent",
        "Cmd-F": "findPersistent",
        "Ctrl-H": "replace",
        "Alt-G": "jumpToLine",
        "Esc": function(cm) { if (cm.getOption("fullScreen")) cm.setOption("fullScreen", false); },
        "Ctrl-S": function() { save(); return false; },
        "Cmd-S": function() { save(); return false; },
        "Ctrl-/": "toggleComment",
        "Cmd-/": "toggleComment",
        "Shift-Alt-Up": "duplicateLine",
        "Shift-Alt-Down": "duplicateLine",
        "Alt-Up": "swapLineUp",
        "Alt-Down": "swapLineDown",
        "Shift-Ctrl-K": "deleteLine"
      }
    });

    // 监听光标移动更新状态栏
    cm.on('cursorActivity', function() {
      const pos = cm.getCursor();
      if (cursorEl) cursorEl.textContent = '行 ' + (pos.line + 1) + ', 列 ' + (pos.ch + 1);
    });

    cm.on('change', onEditorChanged);
    cm.on('compositionstart', function() { composing = true; });
    cm.on('compositionend', function() { composing = false; onEditorChanged(); });

    setTimeout(() => { if (cm) cm.refresh(); }, 50);

    // 【新增】监听容器尺寸变化，实时刷新 CodeMirror
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(() => {
        if (cm) cm.refresh();
      });
      ro.observe(editorBox);
    }
  }

  // 8. 编辑区变动处理
  function onEditorChanged() {
    updateStats();
    scheduleAutosave();
    if (composing) return;
    markDirty();
    schedulePreview();
  }

  function markDirty() {
    isDirty = true;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { statusEl.textContent = '未保存'; }, 300);
  }

  function updateStats() {
    clearTimeout(statsTimer);
    statsTimer = setTimeout(() => {
      if (!cm) return;
      const text = cm.getValue();
      if (statsCharsEl) statsCharsEl.textContent = text.length;
      if (statsLinesEl) statsLinesEl.textContent = (text === '' ? 0 : text.split('\n').length);
    }, 500);
  }

  // 9. 自动保存与恢复
  function writeLocal() {
    if (!cm) return;
    try {
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ content: cm.getValue(), ts: Date.now() }));
      const t = new Date();
      const pad = n => String(n).padStart(2, '0');
      if (statsAutosaveEl) {
        statsAutosaveEl.textContent = '已保存到本地 ' + pad(t.getHours()) + ':' + pad(t.getMinutes()) + ':' + pad(t.getSeconds());
        statsAutosaveEl.classList.remove('flash');
        void statsAutosaveEl.offsetWidth;
        statsAutosaveEl.classList.add('flash');
      }
    } catch (e) {}
  }

  function scheduleAutosave() {
    const now = Date.now();
    if (now - lastForceSave > 15000) {
      writeLocal();
      lastForceSave = now;
      return;
    }
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      writeLocal();
      lastForceSave = Date.now();
    }, AUTOSAVE_DEBOUNCE);
  }

  function clearLocal() {
    try { localStorage.removeItem(AUTOSAVE_KEY); } catch (e) {}
    if (statsAutosaveEl) statsAutosaveEl.textContent = '';
  }

  function readLocal() {
    try {
      const raw = localStorage.getItem(AUTOSAVE_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || typeof obj.content !== 'string') return null;
      return obj;
    } catch (e) { return null; }
  }

  function formatTs(ts) {
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  // 10. 保存逻辑
  async function save() {
    if (!cm) return;
    statusEl.textContent = '保存中…';
    const text = cm.getValue();

    const payload = { path: pagePath };
    function extract(s, e) {
      const a = text.indexOf(s);
      if (a === -1) return null;
      const b = text.indexOf(e, a + s.length);
      if (b === -1) return null;
      let content = text.slice(a + s.length, b).replace(/^\n+|\n+$/g, '');
      
      // 自动去除整体缩进
      const lines = content.split('\n');
      let minIndent = Infinity;
      lines.forEach(line => {
        if (!line.trim()) return;
        const match = line.match(/^(\s*)/);
        if (match) minIndent = Math.min(minIndent, match[1].length);
      });
      if (minIndent > 0 && minIndent !== Infinity) {
        content = lines.map(line => line.slice(minIndent)).join('\n');
      }
      return content;
    }

    const st = extract(STYLE_START_MARK, STYLE_END_MARK);
    const ed = extract(EDIT_START_MARK, EDIT_END_MARK);
    const sc = extract(SCRIPT_START_MARK, SCRIPT_END_MARK);

    if (st !== null) payload.style = st;
    if (ed !== null) payload.editable = ed;
    if (sc !== null) payload.script = sc;
    if (st === null && ed === null && sc === null) payload.content = text;

    const summaryEl = document.getElementById('edSummary');
    const editSummary = summaryEl ? summaryEl.value.trim() : '';
    if (editSummary) payload.editSummary = editSummary;

    try {
      const r = await fetch('/api/page-content', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await r.json();

      if (r.ok && data.success) {
        isDirty = false;
        clearLocal();
        statusEl.textContent = '已保存';
        
        let msg = '已保存。\n\nCloudflare Pages 正在重新部署，约 1 分钟后刷新页面即可看到。';
        if (data.withdrawnReview) {
          msg += '\n\n⚠ 该草稿原本在审核中。因为你的修改，审核已被自动撤回。\n\n改完后请重新提交审核。';
        }
        await fw.ui.alert(msg, { type: 'success' });
      } else {
        await fw.ui.alert('保存失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
        statusEl.textContent = '保存失败';
      }
    } catch (e) {
      await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
      statusEl.textContent = '保存失败';
    }
  }

  // 11. 删除逻辑
  async function deleteFile() {
    const ok = await fw.ui.confirm(
      '确定删除这个文件？\n\n操作不可撤销。',
      { title: '删除文件', type: 'danger', okLabel: '删除' }
    );
    if (!ok) return;

    if (isDirty) {
      const ok2 = await fw.ui.confirm('你还有未保存的修改，删除后将一并丢失。', { type: 'danger' });
      if (!ok2) return;
    }

    statusEl.textContent = '删除中…';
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
        await fw.ui.alert('文件已删除。', { type: 'success' });
        closeEditor();
      } else {
        await fw.ui.alert('删除失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
        statusEl.textContent = '删除失败';
      }
    } catch (e) {
      await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
      statusEl.textContent = '删除失败';
    }
  }

  // 12. 预览与分屏逻辑
  function buildPreviewHtml() {
    if (!cm) return '';
    const text = cm.getValue();
    if (!text) return '';
    if (text.indexOf('<!DOCTYPE') === 0 || text.indexOf('<html') !== -1) return text;
    if (!cachedSkeleton) return '';

    function extract(s, e) {
      const a = text.indexOf(s);
      if (a === -1) return null;
      const b = text.indexOf(e, a + s.length);
      if (b === -1) return null;
      return text.slice(a + s.length, b);
    }
    function replaceSec(html, s, e, content) {
      const a = html.indexOf(s);
      if (a === -1) return html;
      const b = html.indexOf(e, a + s.length);
      if (b === -1) return html;
      return html.slice(0, a + s.length) + '\n' + content + '\n' + html.slice(b);
    }

    let html = cachedSkeleton;
    const st = extract(STYLE_START_MARK, STYLE_END_MARK);
    const ed = extract(EDIT_START_MARK, EDIT_END_MARK);
    const sc = extract(SCRIPT_START_MARK, SCRIPT_END_MARK);
    if (st !== null) html = replaceSec(html, STYLE_START_MARK, STYLE_END_MARK, st);
    if (ed !== null) html = replaceSec(html, EDIT_START_MARK, EDIT_END_MARK, ed);
    if (sc !== null) html = replaceSec(html, SCRIPT_START_MARK, SCRIPT_END_MARK, sc);

    const injectHead = `<base href="${location.origin}/drafts/">`;
    html = html.replace('<head>', '<head>' + injectHead);

    const injectScript = `
      <script>
        document.addEventListener('click', function(e) {
          const a = e.target.closest('a');
          if (a && a.getAttribute('href') && !a.getAttribute('href').startsWith('#')) {
            e.preventDefault();
          }
        });
      <\/script>
    `;
    if (html.indexOf('</body>') !== -1) html = html.replace('</body>', injectScript + '</body>');
    else html += injectScript;
    return html;
  }

  function refreshPreview() {
    if (!previewOpen) return;
    const html = buildPreviewHtml();
    previewFrame.srcdoc = html || '<p style="padding:20px;font-family:sans-serif;color:#888;">暂无可预览内容</p>';
  }

  function schedulePreview() {
    if (!previewOpen) return;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(refreshPreview, 600);
  }

  function togglePreview() {
    previewOpen = !previewOpen;
    previewBox.style.display = previewOpen ? 'block' : 'none';
    resizerEl.style.display = previewOpen ? 'block' : 'none';
    
    if (previewOpen) {
      previewBox.style.height = '50%';
      refreshPreview();
    }
    renderTabs();
    
    requestAnimationFrame(() => { if (cm) cm.refresh(); });
  }

  // 13. 渲染标签页
  function renderTabs() {
    if (!tabsBar) return;
    let html = `
      <div class="pseh-tab active" title="${fw.esc(pagePath)}">
        <span class="tab-icon">📄</span>
        <span>${fw.esc(pagePath.split('/').pop())}</span>
      </div>
    `;
    if (previewOpen) {
      html += `
        <div class="pseh-tab" id="tabPreview">
          <span class="tab-icon">👁️</span>
          <span>预览</span>
          <button type="button" class="tab-close" id="tabClosePreview" title="关闭预览">×</button>
        </div>
      `;
    }
    tabsBar.innerHTML = html;

    const closeBtn = document.getElementById('tabClosePreview');
    if (closeBtn) {
      closeBtn.addEventListener('click', function(e) {
        e.stopPropagation();
        togglePreview();
      });
    }
  }

  // 14. 拖拽逻辑
  let isDragging = false;
  resizerEl.addEventListener('pointerdown', function(e) {
    isDragging = true;
    resizerEl.classList.add('is-dragging');
    e.preventDefault();
    resizerEl.setPointerCapture(e.pointerId);
  });

  resizerEl.addEventListener('pointermove', function(e) {
    if (!isDragging) return;
    const containerRect = document.getElementById('edMain').getBoundingClientRect();
    let newHeight = e.clientY - containerRect.top;
    
    const minHeight = 30;
    const maxHeight = containerRect.height - 30;
    if (newHeight < minHeight) newHeight = minHeight;
    if (newHeight > maxHeight) newHeight = maxHeight;
    
    previewBox.style.height = newHeight + 'px';
    if (cm) cm.refresh();
  });

  resizerEl.addEventListener('pointerup', function(e) {
    if (isDragging) {
      isDragging = false;
      resizerEl.classList.remove('is-dragging');
      resizerEl.releasePointerCapture(e.pointerId);
    }
  });

  // 15. 菜单与 UI 绑定
  function bindMenus() {
    const menuItems = panel.querySelectorAll('.pseh-menu-item');
    menuItems.forEach(item => {
      const title = item.querySelector('span');
      if (!title) return;
      
      title.addEventListener('click', function(e) {
        e.stopPropagation();
        const isOpen = item.classList.contains('open');
        menuItems.forEach(i => i.classList.remove('open'));
        if (!isOpen) item.classList.add('open');
      });
      
      title.addEventListener('mouseenter', function() {
        if (document.querySelector('.pseh-menu-item.open')) {
          menuItems.forEach(i => i.classList.remove('open'));
          item.classList.add('open');
        }
      });
    });

    document.addEventListener('click', function() {
      menuItems.forEach(i => i.classList.remove('open'));
    });

    document.getElementById('menuSave').addEventListener('click', () => {
      if (isBlankMode) return fw.ui.alert('请先在左侧选择草稿，或返回沙盒站新建草稿。', { type: 'warn' });
      save();
    });
    document.getElementById('menuDelete').addEventListener('click', () => {
      if (isBlankMode) return fw.ui.alert('当前没有打开任何文件。', { type: 'warn' });
      deleteFile();
    });
    document.getElementById('menuClose').addEventListener('click', closeEditor);
    document.getElementById('menuPreview').addEventListener('click', togglePreview);
    
    // 快捷键弹窗
    const shortcutModal = document.getElementById('edShortcutModal');
    document.getElementById('menuShortcut').addEventListener('click', () => { shortcutModal.hidden = false; });
    document.getElementById('edShortcutBtn').addEventListener('click', () => { shortcutModal.hidden = false; });
    document.getElementById('edShortcutClose').addEventListener('click', () => { shortcutModal.hidden = true; });
    shortcutModal.addEventListener('click', (e) => {
      if (e.target === shortcutModal) shortcutModal.hidden = true;
    });
  }

  function bindUI() {
    // 恢复本地内容
    document.getElementById('edRecoveryRestore').addEventListener('click', () => {
      if (!pendingLocalContent || !cm) return;
      cm.setValue(pendingLocalContent.content);
      updateStats();
      markDirty();
      schedulePreview();
      recoveryBox.hidden = true;
      pendingLocalContent = null;
      statusEl.textContent = '已恢复本地内容（未保存）';
    });

    document.getElementById('edRecoveryDiscard').addEventListener('click', () => {
      clearLocal();
      recoveryBox.hidden = true;
      pendingLocalContent = null;
    });

    window.addEventListener('beforeunload', function(e) {
      if (isDirty) e.preventDefault();
    });
  }

  function closeEditor() {
    if (isDirty) {
      if (!confirm('有未保存的修改，确定关闭吗？')) return;
    }
    // 如果是新标签页打开的，尝试关闭标签页；否则退回沙盒
    if (window.opener || window.history.length === 1) {
      window.close();
    } else {
      window.history.back();
    }
  }

  // 16. CodeMirror 动态加载器
  async function loadCodeMirror() {
    if (window.CodeMirror) return Promise.resolve();

    return new Promise((resolve, reject) => {
      if (!document.querySelector('link[data-cm]')) {
        const cssFiles = [
          '/css/codemirror/codemirror.min.css',
          '/css/codemirror/show-hint.min.css',
          '/css/codemirror/dialog.css',
          '/css/codemirror/fullscreen.css',
          '/css/codemirror/foldgutter.min.css'
        ];
        cssFiles.forEach(href => {
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = href;
          link.setAttribute('data-cm', '1');
          document.head.appendChild(link);
        });
      }

      function loadScript(src) {
        return new Promise(res => {
          const s = document.createElement('script');
          s.src = src;
          s.onload = res;
          s.onerror = () => { console.warn('插件加载失败:', src); res(); };
          document.head.appendChild(s);
        });
      }

      loadScript('/js/vendor/codemirror/codemirror.min.js').then(() => {
        const plugins = [
          '/js/vendor/codemirror/xml.min.js',
          '/js/vendor/codemirror/javascript.min.js',
          '/js/vendor/codemirror/css.min.js',
          '/js/vendor/codemirror/htmlmixed.min.js',
          '/js/vendor/codemirror/matchbrackets.min.js',
          '/js/vendor/codemirror/foldcode.min.js',
          '/js/vendor/codemirror/xml-fold.min.js', 
          '/js/vendor/codemirror/foldgutter.min.js',
          '/js/vendor/codemirror/matchtags.min.js', 
          '/js/vendor/codemirror/closetag.min.js',
          '/js/vendor/codemirror/closebrackets.min.js',
          '/js/vendor/codemirror/match-highlighter.js', 
          '/js/vendor/codemirror/show-hint.min.js',
          '/js/vendor/codemirror/xml-hint.min.js',
          '/js/vendor/codemirror/html-hint.min.js',
          '/js/vendor/codemirror/dialog.js',
          '/js/vendor/codemirror/searchcursor.js',
          '/js/vendor/codemirror/search.js',
          '/js/vendor/codemirror/jump-to-line.js',
          '/js/vendor/codemirror/fullscreen.js',
          '/js/vendor/codemirror/comment.min.js',
          '/js/vendor/codemirror/mark-selection.min.js',
          '/js/vendor/codemirror/trailingspace.min.js',
          '/js/vendor/beautify-html.min.js'
        ];
        Promise.all(plugins.map(loadScript)).then(() => {
          if (window.CodeMirror) resolve();
          else reject(new Error('CodeMirror 核心加载失败'));
        });
      }).catch(reject);
    });
  }

})();