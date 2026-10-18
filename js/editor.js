// ============================================================
// 独立源码编辑器 (editor.js)
// 依赖：window.fw (core.js, account.js)
// ============================================================

(function () {
  'use strict';

  // 1. 解析 URL 参数
  const urlParams = new URLSearchParams(location.search);
  let pagePath = (urlParams.get('path') || '').trim().replace(/^\//, '');
  const isBlankMode = !pagePath; // 标记是否为空白模式

  const app = document.getElementById('editorApp');
  if (!app) {
    alert('找不到 #editorApp 节点');
    return;
  }

  document.body.classList.add('editor-page');

  // 2. 注入 HTML 骨架
  const panel = document.createElement('div');
  panel.className = 'page-source-edit-panel';
  panel.innerHTML = `
    <!-- 顶部：菜单栏（全宽） -->
    <div class="page-source-edit-header">
      <div class="pseh-left">
        <span class="page-source-edit-title" title="${fw.esc(pagePath)}">${fw.esc(pagePath.split('/').pop() || '未命名')}</span>
        <span class="page-source-edit-status" id="edStatus">正在加载...</span>
      </div>
      <div class="pseh-menu-bar">
        <div class="pseh-menu-item" data-menu="file">
          <span>文件</span>
          <div class="pseh-menu-dropdown">
            <button type="button" class="pseh-menu-btn" id="menuSave">保存</button>
            <button type="button" class="pseh-menu-btn danger" id="menuDelete">删除</button>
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
        <div class="ed-sidebar-header"><span>资源管理器</span></div>
        <div class="ed-draft-list" id="edDraftList">
          <div style="padding: 10px; color: var(--text-muted); font-size: 0.85rem;">正在加载…</div>
        </div>
      </div>

      <!-- 右侧主区域 -->
      <div class="ed-main-wrapper">
        
        <!-- 预览恢复提示 -->
        <div class="page-source-edit-recovery" id="edRecovery" hidden>
          <span>发现未保存的本地内容（<span id="edRecoveryTime"></span>）</span>
          <div class="page-source-edit-recovery-actions">
            <button type="button" class="page-source-edit-btn" id="edRecoveryDiscard">忽略</button>
            <button type="button" class="page-source-edit-btn primary" id="edRecoveryRestore">恢复</button>
          </div>
        </div>

        <!-- 编辑与预览区（上下分栏） -->
        <div class="page-source-edit-body" id="edBody">
          <div class="page-source-edit-main" id="edMain">
            
            <!-- 上方：预览面板 -->
            <div class="ed-panel" id="edPreviewWrap" style="display: none; flex: none; height: 50%;">
              <div class="pseh-tabs-bar" id="edPreviewTabsBar"></div>
              <div class="page-source-edit-preview" id="edPreviewBox" style="flex: 1; min-height: 0;">
                <iframe class="page-source-edit-iframe" id="edIframe" sandbox="allow-scripts" title="预览"></iframe>
              </div>
            </div>
            
            <!-- 拖拽条 -->
            <div class="pseh-resizer" id="edResizer" style="display: none;"></div>
            
            <!-- 下方：编辑面板 -->
            <div class="ed-panel" style="flex: 1; min-height: 0;">
              <div class="pseh-tabs-bar" id="edEditorTabsBar"></div>
              <div class="page-source-edit-editor" id="edEditor"></div>
            </div>
            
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
          <div class="shortcut-group">
            <div class="shortcut-title">基础编辑</div>
            <div class="shortcut-row"><span>保存草稿</span> <kbd>Ctrl</kbd> + <kbd>S</kbd></div>
            <div class="shortcut-row"><span>格式化代码</span> <kbd>Shift</kbd> + <kbd>Alt</kbd> + <kbd>F</kbd></div>
            <div class="shortcut-row"><span>注释/取消</span> <kbd>Ctrl</kbd> + <kbd>/</kbd></div>
            <div class="shortcut-row"><span>多光标选中</span> <kbd>Ctrl</kbd> + <kbd>D</kbd></div>
          </div>
        </div>
      </div>
    </div>
  `;
  app.appendChild(panel);

  // ==========================================
  // 以下为逻辑控制部分
  // ==========================================
  const $ = id => document.getElementById(id);
  let cm = null;
  let isDirty = false;
  let previewOpen = false;
  let cachedSkeleton = '';
  let pendingLocalContent = null;
  let isDragging = false;

  // 启动初始化
  init();

  async function init() {
    try {
      // 1. 等待登录状态
      if (fw.rolesReady) {
        await Promise.race([
          fw.rolesReady,
          new Promise((_, rej) => setTimeout(() => rej(new Error('账号信息加载超时')), 3000))
        ]).catch(e => console.warn(e.message));
      }

      // 2. 绑定 UI
      bindMenus();
      bindUI();
      loadDraftList();
      
      // 3. 显示缩进
      const cu = fw.getCurrentUser && fw.getCurrentUser();
      const tabSize = (cu && cu.tab_size) || 2;
      if ($('edTabSize')) $('edTabSize').textContent = tabSize;

      // 4. 处理内容
      if (isBlankMode) {
        $('edStatus').textContent = '未选择文件';
        initCodeMirror('<!-- 请从左侧资源管理器选择文件，或返回沙盒站新建草稿 -->');
      } else {
        $('edStatus').textContent = '正在获取内容...';
        await loadContent();
        $('edStatus').textContent = '已加载';
      }
    } catch (e) {
      console.error('Init Error:', e);
      if ($('edStatus')) $('edStatus').textContent = '加载失败';
      fw.ui.alert('初始化失败：' + e.message, { type: 'error' });
    }
  }

  async function loadContent() {
    const res = await fetch('/api/page-content?path=' + encodeURIComponent(pagePath), { credentials: 'same-origin' });
    if (!res.ok) throw new Error('无法获取文件内容 (HTTP ' + res.status + ')');
    const data = await res.json();
    cachedSkeleton = data.content;

    const cu = fw.getCurrentUser && fw.getCurrentUser();
    const showFrame = !cu || cu.show_frame !== false;

    let initialContent = '';
    if (showFrame) {
      initialContent = data.content;
    } else {
      const parts = [];
      const indent = (txt, sp) => (txt || '').trim().split('\n').map(l => l ? ' '.repeat(sp) + l : '').join('\n');
      if (data.hasStyleBoundary) parts.push('<!-- STYLE_START -->\n' + indent(data.style, 2) + '\n<!-- STYLE_END -->');
      if (data.hasEditBoundary) parts.push('<!-- EDIT_START -->\n' + indent(data.editable, 2) + '\n<!-- EDIT_END -->');
      if (data.hasScriptBoundary) parts.push('<!-- SCRIPT_START -->\n' + indent(data.script, 2) + '\n<!-- SCRIPT_END -->');
      initialContent = parts.join('\n\n');
    }

    initCodeMirror(initialContent);

    // 本地恢复检查
    const local = readLocal();
    if (local && local.content !== initialContent) {
      pendingLocalContent = local;
      if ($('edRecoveryTime')) $('edRecoveryTime').textContent = new Date(local.ts).toLocaleString();
      if ($('edRecovery')) $('edRecovery').hidden = false;
    }
  }

  function initCodeMirror(initialContent) {
    if (!window.CodeMirror) {
      $('edEditor').innerHTML = '<div style="padding:20px;color:red;">编辑器核心加载失败，请刷新重试。</div>';
      return;
    }
    
    $('edEditor').innerHTML = '';
    cm = window.CodeMirror($('edEditor'), {
      value: initialContent,
      mode: 'htmlmixed',
      lineNumbers: true,
      matchBrackets: true,
      matchTags: { bothTags: true },
      autoCloseTags: true,
      autoCloseBrackets: true,
      foldGutter: true,
      gutters: ["CodeMirror-linenumbers", "CodeMirror-foldgutter"],
      indentUnit: 2,
      tabSize: 2,
      styleActiveLine: true,
      extraKeys: {
        "Ctrl-S": () => { save(); return false; },
        "Cmd-S": () => { save(); return false; }
      }
    });

    cm.on('cursorActivity', () => {
      const pos = cm.getCursor();
      if ($('edCursor')) $('edCursor').textContent = `行 ${pos.line + 1}, 列 ${pos.ch + 1}`;
    });

    cm.on('change', () => {
      if (!cm) return;
      isDirty = true;
      if ($('edStatus')) $('edStatus').textContent = '未保存';
      updateStats();
      
      if (!isDragging) {
        // 简单防抖自动保存
        clearTimeout(window._autoSaveTimer);
        window._autoSaveTimer = setTimeout(() => {
          localStorage.setItem('fw:autosave:' + pagePath, JSON.stringify({ content: cm.getValue(), ts: Date.now() }));
          if ($('edStatsAutosave')) $('edStatsAutosave').textContent = '已保存到本地 ' + new Date().toLocaleTimeString();
        }, 2000);
      }
    });

    setTimeout(() => { if (cm) cm.refresh(); }, 100);
    renderTabs();
  }

  function updateStats() {
    if (!cm) return;
    const text = cm.getValue();
    if ($('edStatsChars')) $('edStatsChars').textContent = text.length;
    if ($('edStatsLines')) $('edStatsLines').textContent = text.split('\n').length;
  }

  async function save() {
    if (!cm || isBlankMode) return fw.ui.alert('当前没有打开任何文件。', { type: 'warn' });
    $('edStatus').textContent = '保存中…';
    const text = cm.getValue();
    const payload = { path: pagePath };

    // 简单的提取逻辑
    const extract = (s, e) => {
      const a = text.indexOf(s), b = text.indexOf(e);
      return (a !== -1 && b !== -1) ? text.slice(a + s.length, b).trim() : null;
    };

    const st = extract('<!-- STYLE_START -->', '<!-- STYLE_END -->');
    const ed = extract('<!-- EDIT_START -->', '<!-- EDIT_END -->');
    const sc = extract('<!-- SCRIPT_START -->', '<!-- SCRIPT_END -->');

    if (st !== null) payload.style = st;
    if (ed !== null) payload.editable = ed;
    if (sc !== null) payload.script = sc;
    if (st === null && ed === null && sc === null) payload.content = text;

    const summary = $('edSummary') ? $('edSummary').value.trim() : '';
    if (summary) payload.editSummary = summary;

    try {
      const r = await fetch('/api/page-content', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await r.json();
      if (r.ok) {
        isDirty = false;
        $('edStatus').textContent = '已保存';
        localStorage.removeItem('fw:autosave:' + pagePath);
        fw.ui.alert('已保存。', { type: 'success' });
      } else {
        throw new Error(data.error || '未知错误');
      }
    } catch (e) {
      $('edStatus').textContent = '保存失败';
      fw.ui.alert('保存失败：' + e.message, { type: 'error' });
    }
  }

  function renderTabs() {
    if ($('edEditorTabsBar')) {
      $('edEditorTabsBar').innerHTML = `
        <div class="pseh-tab active">
          <span class="tab-icon">📄</span>
          <span>${fw.esc(pagePath.split('/').pop() || '未命名')}</span>
        </div>
      `;
    }
    if ($('edPreviewTabsBar')) {
      if (previewOpen) {
        $('edPreviewTabsBar').innerHTML = `
          <div class="pseh-tab active">
            <span class="tab-icon">👁️</span>
            <span>预览</span>
            <button class="tab-close" onclick="document.getElementById('menuPreview').click()">×</button>
          </div>
        `;
      } else {
        $('edPreviewTabsBar').innerHTML = '';
      }
    }
  }

  function bindUI() {
    if ($('edShortcutBtn')) $('edShortcutBtn').onclick = () => $('edShortcutModal').hidden = false;
    if ($('edShortcutClose')) $('edShortcutClose').onclick = () => $('edShortcutModal').hidden = true;

    // 拖拽
    const resizer = $('edResizer');
    if (resizer) {
      resizer.addEventListener('pointerdown', (e) => {
        isDragging = true;
        document.body.classList.add('is-resizing');
        resizer.setPointerCapture(e.pointerId);
      });
      resizer.addEventListener('pointermove', (e) => {
        if (!isDragging || !$('edMain')) return;
        const rect = $('edMain').getBoundingClientRect();
        let h = e.clientY - rect.top;
        if (h < 30) h = 30;
        if (h > rect.height - 30) h = rect.height - 30;
        if ($('edPreviewWrap')) $('edPreviewWrap').style.height = h + 'px';
        if (cm) cm.refresh();
      });
      resizer.addEventListener('pointerup', (e) => {
        isDragging = false;
        document.body.classList.remove('is-resizing');
        resizer.releasePointerCapture(e.pointerId);
      });
    }
  }

  function bindMenus() {
    const closeAllMenus = () => document.querySelectorAll('.pseh-menu-item').forEach(el => el.classList.remove('open'));
    
    document.querySelectorAll('.pseh-menu-item > span').forEach(span => {
      span.onclick = (e) => {
        e.stopPropagation();
        const item = span.parentNode;
        const wasOpen = item.classList.contains('open');
        closeAllMenus();
        if (!wasOpen) item.classList.add('open');
      };
    });
    document.addEventListener('click', closeAllMenus);

    if ($('menuSave')) $('menuSave').onclick = save;
    if ($('menuPreview')) $('menuPreview').onclick = () => {
      previewOpen = !previewOpen;
      $('edPreviewWrap').style.display = previewOpen ? 'flex' : 'none';
      $('edResizer').style.display = previewOpen ? 'block' : 'none';
      renderTabs();
      if (previewOpen) {
        // 极简预览逻辑
        if ($('edIframe')) $('edIframe').srcdoc = cm.getValue();
      }
      requestAnimationFrame(() => cm && cm.refresh());
    };
    if ($('menuClose')) $('menuClose').onclick = () => window.location.href = '/sandbox/';
    if ($('menuDelete')) $('menuDelete').onclick = async () => {
      if (!confirm('确定删除吗？')) return;
      await fetch('/api/delete-page', { method: 'POST', body: JSON.stringify({ path: pagePath }) });
      window.location.href = '/sandbox/';
    };
  }

  async function loadDraftList() {
    const listEl = $('edDraftList');
    if (!listEl) return;
    const cu = fw.getCurrentUser && fw.getCurrentUser();
    if (!cu) return listEl.innerHTML = '<div style="padding:10px;color:#888;">未登录</div>';
    
    try {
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
    } catch (e) {
      listEl.innerHTML = '<div style="padding:10px;color:red;">加载失败</div>';
    }
  }

  // 针对 CodeMirror 的动态加载
  (async function bootCodeMirror() {
    if (window.CodeMirror) return;
    const scripts = [
      '/js/vendor/codemirror/codemirror.min.js',
      '/js/vendor/codemirror/xml.min.js', '/js/vendor/codemirror/javascript.min.js',
      '/js/vendor/codemirror/css.min.js', '/js/vendor/codemirror/htmlmixed.min.js',
      '/js/vendor/codemirror/matchbrackets.min.js', '/js/vendor/codemirror/closebrackets.min.js',
      '/js/vendor/codemirror/closetag.min.js', '/js/vendor/codemirror/foldcode.min.js',
      '/js/vendor/codemirror/xml-fold.min.js', '/js/vendor/codemirror/foldgutter.min.js'
    ];
    const load = src => new Promise(res => {
      const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = res; document.head.appendChild(s);
    });
    for (const src of scripts) await load(src);
    console.log('CodeMirror 加载完毕');
  })();

})();