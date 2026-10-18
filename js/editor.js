// ============================================================
// 独立源码编辑器 (editor.js) - 最终稳定版
// ============================================================

(function () {
  'use strict';

  const urlParams = new URLSearchParams(location.search);
  const pagePath = (urlParams.get('path') || '').trim().replace(/^\//, '');
  const isBlankMode = !pagePath;

  const app = document.getElementById('editorApp');
  if (!app) return;

  document.body.classList.add('editor-page');

  // ================= HTML 骨架注入 =================
  app.innerHTML = `
    <div class="page-source-edit-panel">
      <!-- 顶栏 -->
      <div class="page-source-edit-header">
        <div class="pseh-left">
          <span class="page-source-edit-title" title="${fw.esc(pagePath)}">${fw.esc(pagePath.split('/').pop() || '未命名')}</span>
          <span class="page-source-edit-status" id="edStatus">正在加载…</span>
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
            </div>
          </div>
        </div>
        <div class="pseh-center">
          <input type="text" class="page-source-edit-summary" id="edSummary" placeholder="编辑摘要（可选）" maxlength="80" autocomplete="off">
        </div>
      </div>

      <!-- 中间区域 -->
      <div class="ed-layout">
        <div class="ed-sidebar">
          <div class="ed-sidebar-header"><span>资源管理器</span></div>
          <div class="ed-draft-list" id="edDraftList">
            <div style="padding: 10px; color: var(--text-muted); font-size: 13px;">正在加载…</div>
          </div>
        </div>

        <div class="ed-main-wrapper">
          <div class="page-source-edit-body" id="edBody">
            <div class="page-source-edit-main" id="edMain">
              
              <!-- 预览区 -->
              <div class="ed-panel" id="edPreviewWrap" style="display: none; height: 50%;">
                <div class="pseh-tabs-bar" id="edPreviewTabsBar"></div>
                <div class="page-source-edit-preview" id="edPreviewBox" style="flex: 1;">
                  <iframe class="page-source-edit-iframe" id="edIframe" sandbox="allow-scripts"></iframe>
                </div>
              </div>
              
              <!-- 拖拽条 -->
              <div class="pseh-resizer" id="edResizer" style="display: none;"></div>
              
              <!-- 编辑区 -->
              <div class="ed-panel" id="edEditorWrap" style="flex: 1;">
                <div class="pseh-tabs-bar" id="edEditorTabsBar"></div>
                <div class="page-source-edit-editor" id="edEditor"></div>
              </div>

            </div>
          </div>
        </div>
      </div>

      <!-- 底栏 -->
      <div class="page-source-edit-stats vscode-statusbar">
        <div class="vsb-left">
          <span class="vsb-item">行 <span id="edStatsLines">1</span></span>
          <span class="vsb-item">字符 <span id="edStatsChars">0</span></span>
        </div>
        <div class="vsb-right">
          <span class="vsb-item" id="edCursor">行 1, 列 1</span>
          <span class="vsb-item">空格: <span id="edTabSize">2</span></span>
          <span class="vsb-item">UTF-8</span>
          <span class="vsb-item">HTML</span>
        </div>
      </div>
    </div>
  `;

  // ================= 逻辑部分 =================
  let cm = null;
  let isDirty = false;
  let previewOpen = false;
  let cachedSkeleton = '';
  let isDragging = false;

  // 1. 立即加载资源管理器
  loadDraftList();

  // 2. 加载编辑器
  async function loadContent() {
    if (isBlankMode) {
      initCM('<!-- 请从左侧资源管理器选择文件 -->');
      return;
    }
    
    // 强制带 cache-buster 防止拿到旧数据
    const res = await fetch('/api/page-content?path=' + encodeURIComponent(pagePath) + '&_t=' + Date.now(), { 
      credentials: 'same-origin' 
    });
    if (!res.ok) throw new Error('获取内容失败 (HTTP ' + res.status + ')');
    
    const data = await res.json();
    cachedSkeleton = data.content;

    // 获取用户设置，如果拿不到用户（未登录或网络慢），默认显示框架
    const cu = window.fw.getCurrentUser ? window.fw.getCurrentUser() : null;
    const showFrame = cu ? cu.show_frame !== false : true;

    let initialContent = '';
    
    if (showFrame) {
      initialContent = data.content;
    } else {
      // 关闭了框架。直接在全文里正则切割，不依赖后端返回的 hasBoundary
      const text = data.content;
      
      const stMatch = text.match(/<!--\s*STYLE_START\s*-->(.*?)<!--\s*STYLE_END\s*-->/s);
      const edMatch = text.match(/<!--\s*EDIT_START\s*-->(.*?)<!--\s*EDIT_END\s*-->/s);
      const scMatch = text.match(/<!--\s*SCRIPT_START\s*-->(.*?)<!--\s*SCRIPT_END\s*-->/s);

      const parts = [];
      if (stMatch) parts.push(`<!-- STYLE_START -->\n${stMatch[1].trim()}\n<!-- STYLE_END -->`);
      if (edMatch) parts.push(`<!-- EDIT_START -->\n${edMatch[1].trim()}\n<!-- EDIT_END -->`);
      if (scMatch) parts.push(`<!-- SCRIPT_START -->\n${scMatch[1].trim()}\n<!-- SCRIPT_END -->`);

      if (parts.length > 0) {
        initialContent = parts.join('\n\n');
      } else {
        // 如果没有任何标记，直接强行砍掉 <body> 以上的内容
        const bodyStart = text.indexOf('<body');
        const bodyEnd = text.lastIndexOf('</body>');
        if (bodyStart !== -1) {
          const openEnd = text.indexOf('>', bodyStart) + 1;
          let inner = text.slice(openEnd, bodyEnd !== -1 ? bodyEnd : text.length).trim();
          // 切掉左侧侧边栏
          inner = inner.replace(/<aside class="left-sidebar".*?<\/aside>/, '');
          inner = inner.replace(/<button class="sidebar-toggle".*?<\/button>/, '');
          initialContent = inner.trim();
        } else {
          initialContent = text;
        }
      }
    }

    initCM(initialContent);
  }

  async function loadDraftList() {
    const listEl = document.getElementById('edDraftList');
    try {
      if (window.fw && window.fw.rolesReady) await window.fw.rolesReady;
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
          const active = pagePath === d.path ? 'active' : '';
          return `<a href="/sandbox/editor.html?path=${d.path}" class="ed-draft-item is-child ${active}">${name}</a>`;
        }).join('')}
      `;
    } catch (e) {
      listEl.innerHTML = '<div style="padding:10px;color:#e05050;font-size:13px;">加载失败</div>';
    }
  }

  // --- CodeMirror 初始化 ---
  function initCM(val) {
    const box = document.getElementById('edEditor');
    box.innerHTML = '';
    cm = window.CodeMirror(box, {
      value: val,
      mode: 'htmlmixed',
      lineNumbers: true,
      matchBrackets: true,
      styleActiveLine: true,
      tabSize: 2,
      extraKeys: { "Ctrl-S": () => { save(); return false; } }
    });

    cm.on('cursorActivity', () => {
      const p = cm.getCursor();
      document.getElementById('edCursor').textContent = `行 ${p.line + 1}, 列 ${p.ch + 1}`;
    });

    cm.on('change', () => {
      isDirty = true;
      document.getElementById('edStatus').textContent = '未保存';
      const text = cm.getValue();
      document.getElementById('edStatsChars').textContent = text.length;
      document.getElementById('edStatsLines').textContent = text.split('\n').length;
    });

    setTimeout(() => cm.refresh(), 100);
  }

  // --- 动态加载 CodeMirror ---
  async function loadCodeMirrorLib() {
    if (window.CodeMirror) return;
    const scripts = [
      '/js/vendor/codemirror/codemirror.min.js',
      '/js/vendor/codemirror/xml.min.js', 
      '/js/vendor/codemirror/javascript.min.js',
      '/js/vendor/codemirror/css.min.js', 
      '/js/vendor/codemirror/htmlmixed.min.js'
    ];
    
    for (const src of scripts) {
      await new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src;
        s.onload = resolve;
        s.onerror = () => reject(new Error('加载失败: ' + src));
        document.head.appendChild(s);
      });
    }
  }

  // --- 保存逻辑 ---
  async function save() {
    if (!cm || isBlankMode) return;
    document.getElementById('edStatus').textContent = '保存中…';
    const text = cm.getValue();
    const payload = { path: pagePath, content: text };

    try {
      const r = await fetch('/api/page-content', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (r.ok) {
        isDirty = false;
        document.getElementById('edStatus').textContent = '已保存';
        fw.ui.alert('保存成功', { type: 'success' });
      } else {
        throw new Error('保存失败');
      }
    } catch (e) {
      document.getElementById('edStatus').textContent = '保存失败';
      fw.ui.alert('保存失败：' + e.message, { type: 'error' });
    }
  }

  // --- 菜单绑定 ---
  function bindUI() {
    // 菜单栏点击
    document.querySelectorAll('.pseh-menu-item > span').forEach(span => {
      span.onclick = (e) => {
        e.stopPropagation();
        const parent = span.parentNode;
        const isOpen = parent.classList.contains('open');
        document.querySelectorAll('.pseh-menu-item').forEach(el => el.classList.remove('open'));
        if (!isOpen) parent.classList.add('open');
      };
    });
    document.addEventListener('click', () => {
      document.querySelectorAll('.pseh-menu-item').forEach(el => el.classList.remove('open'));
    });

    // 菜单项
    document.getElementById('menuSave').onclick = save;
    document.getElementById('menuClose').onclick = () => window.location.href = '/sandbox/';
    
    // 分屏预览
    document.getElementById('menuPreview').onclick = () => {
      previewOpen = !previewOpen;
      document.getElementById('edPreviewWrap').style.display = previewOpen ? 'flex' : 'none';
      document.getElementById('edResizer').style.display = previewOpen ? 'block' : 'none';
      renderTabs();
      if (previewOpen && cm) {
        document.getElementById('edIframe').srcdoc = cm.getValue();
      }
      setTimeout(() => { if (cm) cm.refresh(); }, 100);
    };

    // 拖拽条
    const resizer = document.getElementById('edResizer');
    resizer.addEventListener('pointerdown', (e) => {
      isDragging = true;
      resizer.setPointerCapture(e.pointerId);
    });
    resizer.addEventListener('pointermove', (e) => {
      if (!isDragging) return;
      const rect = document.getElementById('edMain').getBoundingClientRect();
      let h = e.clientY - rect.top;
      if (h < 50) h = 50;
      if (h > rect.height - 50) h = rect.height - 50;
      document.getElementById('edPreviewWrap').style.height = h + 'px';
      if (cm) cm.refresh();
    });
    resizer.addEventListener('pointerup', (e) => {
      isDragging = false;
      resizer.releasePointerCapture(e.pointerId);
    });
  }

  // --- 渲染 Tab ---
  function renderTabs() {
    const title = pagePath.split('/').pop() || '未命名';
    document.getElementById('edEditorTabsBar').innerHTML = `
      <div class="pseh-tab active"><span>📄</span><span>${title}</span></div>
    `;
    document.getElementById('edPreviewTabsBar').innerHTML = previewOpen ? `
      <div class="pseh-tab active">
        <span>👁️</span><span>预览</span>
        <button class="tab-close" onclick="document.getElementById('menuPreview').click()">×</button>
      </div>
    ` : '';
  }

})();