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

              <div class="ed-panel" id="edPreviewWrap" style="display: none; height: 50%;">
                <div class="pseh-tabs-bar" id="edPreviewTabsBar"></div>
                <div class="page-source-edit-preview" style="flex: 1;">
                  <iframe class="page-source-edit-iframe" id="edIframe" sandbox="allow-scripts" style="width:100%;height:100%;border:none;background:#fff;"></iframe>
                </div>
              </div>

              <div class="pseh-resizer" id="edResizer" style="display: none;"></div>

              <div class="ed-panel" id="edEditorWrap" style="flex: 1;">
                <div class="pseh-tabs-bar" id="edEditorTabsBar"></div>
                <div class="page-source-edit-editor" id="edEditor"></div>
              </div>

            </div>
          </div>
        </div>
      </div>

      <div class="vscode-statusbar">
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
    </div>`;

  // ================= 逻辑部分 =================
  let cm = null;
  let isDirty = false;
  let previewOpen = false;
  let cachedSkeleton = '';
  let isDragging = false;

  // 完整的预览生成函数
  function refreshPreview() {
    if (!previewOpen || !cm) return;
    const text = cm.getValue();
    let html = '';
    
    // 如果是完整文件，直接显示
    if (text.indexOf('<!DOCTYPE') === 0 || text.indexOf('<html') !== -1) {
      html = text;
    } else if (cachedSkeleton) {
      // 如果是局部片段，用骨架拼装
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

    // 注入 base 标签让相对路径正常解析
    const injectHead = `<base href="${location.origin}/drafts/">`;
    html = html.replace('<head>', '<head>' + injectHead);
    
    // 注入拦截 a 标签点击的脚本
    const injectScript = `<script>document.addEventListener('click',e=>{const a=e.target.closest('a');if(a&&a.getAttribute('href')&&!a.getAttribute('href').startsWith('#')){e.preventDefault();}});<\/script>`;
    if (html.indexOf('</body>') !== -1) html = html.replace('</body>', injectScript + '</body>');
    else html += injectScript;

    document.getElementById('edIframe').srcdoc = html;
  }

  // 启动流程
  init();

  async function init() {
    try {
      // 1. 加载资源管理器
      loadDraftList();
      
      // 2. 必须先等待账号状态加载完毕，否则拿不到 show_frame 设置
      if (window.fw && window.fw.rolesReady) {
        await window.fw.rolesReady;
      }

      // 3. 加载 CodeMirror 库文件
      await loadCodeMirrorLib();

      // 4. 加载文本内容（修复 ESLint 警告：这里调用了 loadContent）
      await loadContent();

      // 5. 绑定 UI 事件并渲染
      bindUI();
      renderTabs();
      
      document.getElementById('edStatus').textContent = '已加载';
    } catch (e) {
      console.error('Init Error:', e);
      document.getElementById('edStatus').textContent = '加载失败';
      document.getElementById('edEditor').innerHTML = `<div style="padding:20px;color:#e05050;">启动失败: ${e.message}</div>`;
    }
  }

  // --- 网络请求与内容处理 ---
  async function loadContent() {
    if (isBlankMode) {
      initCM('<!-- 请从左侧资源管理器选择文件 -->');
      return;
    }
    
    // 带上时间戳防止浏览器缓存旧数据
    const res = await fetch('/api/page-content?path=' + encodeURIComponent(pagePath) + '&_t=' + Date.now(), { 
      credentials: 'same-origin' 
    });
    if (!res.ok) throw new Error('获取内容失败 (HTTP ' + res.status + ')');
    
    const data = await res.json();
    cachedSkeleton = data.content;

    // 此时账号信息已绝对就绪，可以安全读取设置
    const cu = window.fw.getCurrentUser ? window.fw.getCurrentUser() : null;
    const showFrame = cu ? cu.show_frame !== false : true;

    let initialContent = '';
    
    if (showFrame) {
      initialContent = data.content;
    } else {
      // 用户关闭了框架，直接在前端进行暴力正则截取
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
        // 兜底：如果没有标记，暴力剥离 body 之外的内容
        const bodyStart = text.indexOf('<body');
        const bodyEnd = text.lastIndexOf('</body>');
        if (bodyStart !== -1) {
          const openEnd = text.indexOf('>', bodyStart) + 1;
          let inner = text.slice(openEnd, bodyEnd !== -1 ? bodyEnd : text.length).trim();
          // 过滤掉页面自带的侧边栏和开关按钮
          inner = inner.replace(/<aside class="left-sidebar".*?<\/aside>/s, '');
          inner = inner.replace(/<button class="sidebar-toggle".*?<\/button>/s, '');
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

    let previewTimer = null;
    cm.on('change', () => {
      isDirty = true;
      document.getElementById('edStatus').textContent = '未保存';
      const text = cm.getValue();
      document.getElementById('edStatsChars').textContent = text.length;
      document.getElementById('edStatsLines').textContent = text.split('\n').length;

      // 实时刷新预览
      if (previewOpen) {
        clearTimeout(previewTimer);
        previewTimer = setTimeout(refreshPreview, 600);
      }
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
    const payload = { path: pagePath };

    const cu = window.fw.getCurrentUser ? window.fw.getCurrentUser() : null;
    const showFrame = cu ? cu.show_frame !== false : true;

    if (showFrame) {
      payload.content = text;
    } else {
      const extract = (s, e) => {
        const a = text.indexOf(s), b = text.indexOf(e);
        if (a !== -1 && b !== -1) {
          let content = text.slice(a + s.length, b).replace(/^\n+|\n+$/g, '');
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
        return null;
      };

      const st = extract('<!-- STYLE_START -->', '<!-- STYLE_END -->');
      const ed = extract('<!-- EDIT_START -->', '<!-- EDIT_END -->');
      const sc = extract('<!-- SCRIPT_START -->', '<!-- SCRIPT_END -->');

      if (st !== null) payload.style = st;
      if (ed !== null) payload.editable = ed;
      if (sc !== null) payload.script = sc;
      if (st === null && ed === null && sc === null) payload.content = text;
    }

    const summary = document.getElementById('edSummary') ? document.getElementById('edSummary').value.trim() : '';
    if (summary) payload.editSummary = summary;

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
        const data = await r.json().catch(() => ({}));
        throw new Error(data.error || '保存失败');
      }
    } catch (e) {
      document.getElementById('edStatus').textContent = '保存失败';
      fw.ui.alert('保存失败：' + e.message, { type: 'error' });
    }
  }

  // --- 菜单绑定 ---
  function bindUI() {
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

    document.getElementById('menuSave').onclick = save;
    document.getElementById('menuClose').onclick = () => window.location.href = '/sandbox/';
    
    // 切换分屏预览
    document.getElementById('menuPreview').onclick = () => {
      previewOpen = !previewOpen;
      document.getElementById('edPreviewWrap').style.display = previewOpen ? 'flex' : 'none';
      document.getElementById('edResizer').style.display = previewOpen ? 'block' : 'none';
      renderTabs();
      if (previewOpen) refreshPreview(); // 直接调用外层的函数
      setTimeout(() => { if (cm) cm.refresh(); }, 100);
    };

    // 拖拽条逻辑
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

    // 防丢失拦截
    window.addEventListener('beforeunload', function (e) {
      if (isDirty) {
        e.preventDefault();
        e.returnValue = '你有未保存的修改，确定要离开吗？';
      }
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