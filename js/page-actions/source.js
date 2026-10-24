// 子模块：源代码展示与编辑
// 挂载于 window.fw.pageActions.source
// 依赖 ctx：container / pagePath / closeAllBlocks
// 说明：paSourceBlock 由主入口模板渲染，本模块直接复用；
//       paSourceEditPanel 仅草稿页使用，由本模块创建
//       如果用户关闭了 show_frame，则只加载区段内容（不包含外框骨架）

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
    // 1. 源代码展示面板（只读）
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
    // 2. 高级编辑器面板（仅草稿页）
    // ============================================================
    
    if (!btnEdit) return; 

    // 常量定义
    const STYLE_START_MARK  = '<!-- STYLE_START -->';
    const STYLE_END_MARK    = '<!-- STYLE_END -->';
    const EDIT_START_MARK   = '<!-- EDIT_START -->';
    const EDIT_END_MARK     = '<!-- EDIT_END -->';
    const SCRIPT_START_MARK = '<!-- SCRIPT_START -->';
    const SCRIPT_END_MARK   = '<!-- SCRIPT_END -->';

    // 创建面板 DOM
    const panel = document.createElement('div');
    panel.className = 'page-source-edit-panel';
    panel.id = 'paSourceEditPanel';
    panel.hidden = true;
    panel.innerHTML = `
      <div class="page-source-edit-header">
        <span class="page-source-edit-title">轻量编辑 · ${fw.esc(pagePath)}</span>
        <div class="page-source-edit-actions">
          <button type="button" class="page-source-edit-btn" id="paSourceEditPreview">预览</button>
          <span class="page-source-edit-status" id="paSourceEditStatus"></span>
          <button type="button" class="page-source-edit-btn" id="paSourceEditClose">关闭</button>
          <button type="button" class="page-source-edit-btn primary" id="paSourceEditSave">保存</button>
        </div>
      </div>
      <div class="page-source-edit-recovery" id="paSourceEditRecovery" hidden>
        <span>检测到未保存的本地修改（<span id="paSourceEditRecoveryTime"></span>），是否恢复？</span>
        <div class="page-source-edit-recovery-actions">
          <button type="button" class="page-source-edit-btn" id="paSourceEditDiscard">忽略</button>
          <button type="button" class="page-source-edit-btn primary" id="paSourceEditRestore">恢复</button>
        </div>
      </div>
      <div class="page-source-edit-body">
        <div class="page-source-edit-editor" id="paSourceEditEditorBox"></div>
        <div class="page-source-edit-preview" id="paSourceEditPreviewBox" hidden>
          <iframe class="page-source-edit-iframe" id="paSourceEditIframe" sandbox="allow-scripts allow-forms allow-popups allow-modals"></iframe>
        </div>
      </div>
      <div class="page-source-edit-stats vscode-statusbar" id="paSourceEditStats">
        <div class="vsb-left"><span class="vsb-item">行 <span id="paSourceStatLines">0</span></span><span class="vsb-item">字符 <span id="paSourceStatChars">0</span></span></div>
        <div class="vsb-right"><span class="vsb-item page-source-edit-stats-autosave" id="paSourceStatAutoSave"></span></div>
      </div>
    `;
    container.appendChild(panel);

    // 面板内的元素
    const editorBox = document.getElementById('paSourceEditEditorBox');
    const statusEl = document.getElementById('paSourceEditStatus');
    const closeBtn = document.getElementById('paSourceEditClose');
    const saveBtn = document.getElementById('paSourceEditSave');
    const previewBtn = document.getElementById('paSourceEditPreview');
    const previewBox = document.getElementById('paSourceEditPreviewBox');
    const previewFrame = document.getElementById('paSourceEditIframe');
    
    const recoveryBox = document.getElementById('paSourceEditRecovery');
    const recoveryTimeEl = document.getElementById('paSourceEditRecoveryTime');
    const recoveryRestore = document.getElementById('paSourceEditRestore');
    const recoveryDiscard = document.getElementById('paSourceEditDiscard');
    
    const statLines = document.getElementById('paSourceStatLines');
    const statChars = document.getElementById('paSourceStatChars');
    const statAutoSave = document.getElementById('paSourceStatAutoSave');

    // 状态变量
    let cm = null;
    let fallbackTa = null;
    let useFallback = false;
    let isLoaded = false;
    let isDirty = false;
    let statusTimer = null;
    let previewOpen = false;
    let previewTimer = null;
    let autosaveTimer = null;
    let pendingLocalContent = null;
    let cachedSkeleton = '';
    
    // 判断是否是框架模式
    const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
    const showFrame = !cu || cu.show_frame !== false;

    // ====== 本地缓存 ======
    const LOCAL_KEY = 'fw:source_edit:' + pagePath;
    
    function readLocal() {
      try {
        const raw = localStorage.getItem(LOCAL_KEY);
        if (!raw) return null;
        return JSON.parse(raw);
      } catch (e) { return null; }
    }
    
    function clearLocal() {
      try { localStorage.removeItem(LOCAL_KEY); } catch (e) {}
      statAutoSave.textContent = '';
    }
    
    function saveLocal() {
      if (!isDirty) return;
      try {
        localStorage.setItem(LOCAL_KEY, JSON.stringify({
          content: getValue(),
          ts: Date.now()
        }));
        statAutoSave.textContent = '已自动保存本地';
      } catch (e) {}
    }
    
    function formatTs(ts) {
      const d = new Date(ts);
      const pad = n => String(n).padStart(2, '0');
      return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }

    // ====== 动态加载 CodeMirror ======
    function loadCodeMirror() {
      return new Promise((resolve, reject) => {
        // 注入备用基础样式，防止外部 CSS 路径错误导致白板
        if (!document.getElementById('cm-base-style')) {
          const style = document.createElement('style');
          style.id = 'cm-base-style';
          style.textContent = `
            .CodeMirror { position: relative; overflow: hidden; height: 500px !important; background: #1e1e1e; color: #d4d4d4; font-family: monospace; }
            .CodeMirror-scroll { overflow: scroll !important; margin-bottom: -50px; margin-right: -50px; padding-bottom: 50px; height: 100%; outline: none; position: relative; z-index: 0; }
            .CodeMirror-sizer { position: relative; border-right: 50px solid transparent; }
            .CodeMirror-gutters { position: absolute; left: 0; top: 0; min-height: 100%; z-index: 3; background: #1e1e1e; border-right: 1px solid #333; }
            .CodeMirror-lines { padding: 4px 0; cursor: text; min-height: 1px; }
            .CodeMirror pre.CodeMirror-line { padding: 0 4px; font-family: inherit; font-size: inherit; border-radius: 0; border-width: 0; background: transparent; margin: 0; white-space: pre; word-wrap: normal; line-height: inherit; color: inherit; z-index: 2; position: relative; overflow: visible; }
            .CodeMirror-linenumber { padding: 0 3px 0 5px; min-width: 20px; text-align: right; color: #858585; white-space: nowrap; }
            .CodeMirror-cursor { border-left: 2px solid #aeafad; position: absolute; pointer-events: none; }
          `;
          document.head.appendChild(style);
        }

        if (window.CodeMirror) return resolve();
        if (document.getElementById('cm-script')) {
          const timer = setInterval(() => {
            if (window.CodeMirror) { clearInterval(timer); resolve(); }
          }, 100);
          setTimeout(() => { clearInterval(timer); if(!window.CodeMirror) reject(new Error('超时')); }, 5000);
          return;
        }
        
        // 尝试加载外部 CSS（如果失败，上面的备用样式也能撑住）
        if (!document.getElementById('cm-link')) {
          const link = document.createElement('link');
          link.id = 'cm-link';
          link.rel = 'stylesheet';
          link.href = '/js/vendor/codemirror/codemirror.min.css';
          document.head.appendChild(link);
        }

        const script = document.createElement('script');
        script.id = 'cm-script';
        script.src = '/js/vendor/codemirror-all.min.js';
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('加载脚本失败'));
        document.body.appendChild(script);
      });
    }

    // ====== 预览逻辑 ======
    function replaceSec(html, start, end, inner) {
      const a = html.indexOf(start);
      const b = html.indexOf(end);
      if (a === -1 || b === -1) return html;
      return html.slice(0, a + start.length) + '\n' + inner + '\n' + html.slice(b);
    }

    function buildPreviewHtml() {
      if (!showFrame) return null; // 局部模式不支持完整预览
      
      let html = cachedSkeleton;
      if (!html) return null;
      
      const text = getValue();
      function extract(s, e) {
        const a = text.indexOf(s);
        const b = text.indexOf(e);
        if (a === -1 || b === -1) return null;
        return text.slice(a + s.length, b);
      }
      
      const st = extract(STYLE_START_MARK, STYLE_END_MARK);
      const ed = extract(EDIT_START_MARK, EDIT_END_MARK);
      const sc = extract(SCRIPT_START_MARK, SCRIPT_END_MARK);
      
      if (st !== null) html = replaceSec(html, STYLE_START_MARK, STYLE_END_MARK, st);
      if (ed !== null) html = replaceSec(html, EDIT_START_MARK, EDIT_END_MARK, ed);
      if (sc !== null) html = replaceSec(html, SCRIPT_START_MARK, SCRIPT_END_MARK, sc);
      
      // 拦截链接点击
      const injectScript = `
        <script>
          document.addEventListener('click', function(e) {
            const a = e.target.closest('a');
            if (a && a.getAttribute('href') && !a.getAttribute('href').startsWith('#')) {
              e.preventDefault();
              alert('不要在预览模式里点击链接喵~');
            }
          });
        <\/script>
      `;
      html = html.replace('</body>', injectScript + '</body>');
      return html;
    }

    function refreshPreview() {
      if (!previewOpen || !showFrame) return;
      const html = buildPreviewHtml();
      if (!html) {
        previewFrame.srcdoc = '<p style="padding:20px;color:#888;">无法预览</p>';
        return;
      }
      previewFrame.srcdoc = html;
    }

    function schedulePreview() {
      if (!previewOpen || !showFrame) return;
      clearTimeout(previewTimer);
      previewTimer = setTimeout(refreshPreview, 600);
    }

    // ====== 编辑器状态更新 ======
    function markDirty() {
      isDirty = true;
      clearTimeout(statusTimer);
      statusTimer = setTimeout(function() { statusEl.textContent = '未保存'; }, 300);
      
      clearTimeout(autosaveTimer);
      autosaveTimer = setTimeout(saveLocal, 2000);
    }

    function updateStats() {
      const text = getValue();
      statChars.textContent = text.length;
      if (cm) statLines.textContent = cm.lineCount();
      else if (fallbackTa) statLines.textContent = text.split('\n').length;
    }

    function onEditorChanged() {
      updateStats();
      markDirty();
      schedulePreview();
    }

    function getValue() {
      return cm ? cm.getValue() : (fallbackTa ? fallbackTa.value : '');
    }

    function setValue(val) {
      if (cm) cm.setValue(val);
      else if (fallbackTa) fallbackTa.value = val;
    }

    // ====== 初始化编辑器 ======
    function initEditor(initialContent) {
      const tabSize = (cu && cu.tab_size) || 2;
      
      if (window.CodeMirror) {
        editorBox.innerHTML = '';
        
        // 【核心修复】用一个具有绝对高度的容器包裹 CodeMirror，防止 flex 布局高度塌陷
        const wrap = document.createElement('div');
        wrap.style.cssText = 'height: 500px; width: 100%; position: relative;';
        editorBox.appendChild(wrap);

        cm = window.CodeMirror(wrap, {
          value: initialContent,
          mode: 'htmlmixed',
          lineNumbers: true,
          matchBrackets: true,
          autoCloseTags: true,
          indentUnit: tabSize,
          tabSize: tabSize,
          indentWithTabs: false,
          lineWrapping: false,
          viewportMargin: Infinity
        });
        
        cm.on('change', onEditorChanged);
        
        // 延迟强制刷新
        setTimeout(function() {
          if (cm) {
            cm.setSize('100%', '100%');
            cm.refresh();
            cm.scrollTo(0, 0);
          }
        }, 100);
      } else {
        useFallback = true;
        editorBox.innerHTML = '<textarea class="page-source-edit-textarea" id="paSourceEditTextarea" spellcheck="false"></textarea>';
        fallbackTa = document.getElementById('paSourceEditTextarea');
        fallbackTa.value = initialContent;
        
        fallbackTa.addEventListener('input', onEditorChanged);
        fallbackTa.addEventListener('keydown', function(e) {
          if (e.key === 'Tab') {
            e.preventDefault();
            const indent = new Array(tabSize + 1).join(' ');
            const s = this.selectionStart, en = this.selectionEnd;
            this.value = this.value.slice(0, s) + indent + this.value.slice(en);
            this.selectionStart = this.selectionEnd = s + indent.length;
            onEditorChanged();
          }
          if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
            e.preventDefault(); save();
          }
        });
        fallbackTa.style.height = 'auto';
        fallbackTa.style.height = fallbackTa.scrollHeight + 'px';
      }
      
      if (window.ResizeObserver) {
        const ro = new ResizeObserver(() => { if (cm) cm.refresh(); });
        ro.observe(editorBox);
      }
    }

    // ====== 打开/关闭 ======
    async function openPanel() {
      panel.hidden = false;
      
      if (isLoaded) {
        if (cm) cm.refresh();
        if (cm) cm.focus();
        return;
      }
      
      statusEl.textContent = '加载中…';
      
      const [cmErr, contentRes] = await Promise.all([
        loadCodeMirror().catch(e => e),
        fetch('/api/page-content?path=' + encodeURIComponent(pagePath), {
          credentials: 'same-origin'
        }).then(r => r.json()).catch(e => ({ error: e.message }))
      ]);
      
      if (cmErr) {
        console.warn('CodeMirror 加载失败，降级:', cmErr.message);
        statusEl.textContent = '降级模式';
      }
      
      if (!contentRes || typeof contentRes.content !== 'string') {
        statusEl.textContent = '加载失败';
        return;
      }
      
      cachedSkeleton = contentRes.content;
      
      let serverContent;
      if (showFrame) {
        serverContent = contentRes.content;
      } else {
        // 删框架模式：只保留区块
        const parts = [];
        if (contentRes.hasStyleBoundary) {
          parts.push(STYLE_START_MARK); parts.push(contentRes.style || ''); parts.push(STYLE_END_MARK);
        }
        if (contentRes.hasEditBoundary) {
          parts.push(EDIT_START_MARK); parts.push(contentRes.editable || ''); parts.push(EDIT_END_MARK);
        }
        if (contentRes.hasScriptBoundary) {
          parts.push(SCRIPT_START_MARK); parts.push(contentRes.script || ''); parts.push(SCRIPT_END_MARK);
        }
        serverContent = parts.join('\n');
      }
      
      initEditor(serverContent);
      
      const local = readLocal();
      if (local && local.content !== serverContent) {
        pendingLocalContent = local;
        recoveryTimeEl.textContent = formatTs(local.ts);
        recoveryBox.hidden = false;
      } else if (local) {
        clearLocal();
      }
      
      isLoaded = true;
      isDirty = false;
      statusEl.textContent = '已加载';
      updateStats();
      
      setTimeout(() => { if (cm) cm.refresh(); }, 100);
      setTimeout(() => { if (cm) cm.refresh(); }, 500);
      if (cm) cm.focus();
    }

    async function closePanel(force) {
      if (isDirty && !force) {
        const ok = await window.fw.ui.confirm('有未保存的修改，确定关闭？', { type: 'warn' });
        if (ok) closePanel(true);
        return;
      }
      panel.hidden = true;
      isDirty = false;
    }

    // ====== 保存 ======
    async function save() {
      saveBtn.disabled = true;
      saveBtn.textContent = '保存中…';
      statusEl.textContent = '';
      
      try {
        const text = getValue();
        const payload = { path: pagePath };
        
        if (showFrame) {
          // 有框架模式：从文本中智能提取区段
          function extract(s, e) {
            const a = text.indexOf(s);
            if (a === -1) return null;
            const b = text.indexOf(e, a + s.length);
            if (b === -1) return null;
            return text.slice(a + s.length, b);
          }
          const st = extract(STYLE_START_MARK, STYLE_END_MARK);
          const ed = extract(EDIT_START_MARK, EDIT_END_MARK);
          const sc = extract(SCRIPT_START_MARK, SCRIPT_END_MARK);
          
          if (st !== null) payload.style = st;
          if (ed !== null) payload.editable = ed;
          if (sc !== null) payload.script = sc;
          if (st === null && ed === null && sc === null) payload.content = text;
        } else {
          // 无框架模式：文本本身就只有区段，直接全量覆盖
          payload.content = text;
        }
        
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
          await window.fw.ui.alert(msg, { type: 'success' });
          closePanel(true);
        } else {
          await window.fw.ui.alert('保存失败：' + (data.error || '未知错误'), { type: 'error' });
        }
      } catch (e) {
        await window.fw.ui.alert('网络错误：' + e.message, { type: 'error' });
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = '保存';
      }
    }

    // ====== 事件绑定 ======
    btnEdit.addEventListener('click', openPanel);
    closeBtn.addEventListener('click', () => closePanel());
    saveBtn.addEventListener('click', save);
    
    previewBtn.addEventListener('click', function() {
      if (!showFrame) {
        fw.ui.alert('你当前关闭了页面框架显示，因此无法使用实时预览。', { type: 'info' });
        return;
      }
      previewOpen = !previewOpen;
      previewBox.hidden = !previewOpen;
      previewBtn.textContent = previewOpen ? '关闭预览' : '预览';
      previewBtn.classList.toggle('active', previewOpen);
      if (previewOpen) refreshPreview();
      requestAnimationFrame(() => { if (cm) cm.refresh(); });
    });
    
    recoveryRestore.addEventListener('click', function() {
      if (!pendingLocalContent) return;
      setValue(pendingLocalContent.content);
      updateStats();
      markDirty();
      schedulePreview();
      recoveryBox.hidden = true;
      pendingLocalContent = null;
      statusEl.textContent = '已恢复本地内容（未保存）';
    });
    
    recoveryDiscard.addEventListener('click', function() {
      clearLocal();
      recoveryBox.hidden = true;
      pendingLocalContent = null;
    });
    
    window.addEventListener('beforeunload', function(e) {
      if (!panel.hidden && isDirty) e.preventDefault();
    });
  }

  window.fw.pageActions.source = { register: register };
})();