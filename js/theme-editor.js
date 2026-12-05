// 板式预览页专用
// 依赖：fw.esc / fw.ui
// 加载页面：/drafts/xxx.css.html
//
// 职责：区分作者与非作者。
//   作者      自动展开编辑器，编辑 ./xxx.css
//   非作者    以只读方式渲染 CSS 源码

(function () {
  'use strict';

  const fw = window.fw;

  const m = location.pathname.match(/^\/drafts\/([a-z0-9-]+)\.css\.html$/);
  if (!m) return;
  const themeId = m[1];
  const cssPath = 'drafts/' + themeId + '.css';

  const contentEl = document.getElementById('themeContent');
  if (!contentEl) return;

  (async function init() {
    try {
      const r = await fetch('/api/meta/theme-content?path=' + encodeURIComponent(cssPath), {
        credentials: 'same-origin',
      });
      const data = await r.json();

      if (!r.ok || !data || typeof data.content !== 'string') {
        contentEl.innerHTML =
          '<h2>加载失败</h2><p>' +
          fw.esc((data && data.error) || '未知错误') +
          '</p>';
        return;
      }

      if (data.canEdit) {
        renderEditor(data.content);
      } else {
        renderReadOnly(data.content);
      }
    } catch (e) {
      contentEl.innerHTML =
        '<h2>加载失败</h2><p>' + fw.esc(e.message || String(e)) + '</p>';
    }
  })();

  function renderReadOnly(content) {
    // 标题用 <h1>，与作者视角的「编辑板式 · xxx.css」保持同一层级。
    //
    // 这里曾经是 '<h2>' + … + '</div>' —— 开标签和闭标签对不上（h2 用
    // div 闭）。浏览器会容错补齐，视觉上几乎看不出来，但 DOM 结构是错的，
    // 读屏软件与后续 CSS 选择器都会受影响。
    contentEl.innerHTML =
      '<h1>' + fw.esc(themeId) + '.css</h1>' +
      '<pre class="theme-source-pre"></pre>';
    contentEl.querySelector('.theme-source-pre').textContent = content;
  }

  function renderEditor(initialContent) {
    contentEl.innerHTML = `
      <h1>编辑板式 · ${fw.esc(themeId)}.css</h1>
      <div class="theme-editor">
        <div class="theme-editor-header">
          <span class="theme-editor-status" id="teStatus">已加载</span>
          <div class="theme-editor-actions">
            <button type="button" class="theme-editor-btn" id="teReset">重置</button>
            <button type="button" class="theme-editor-btn primary" id="teSave">保存</button>
          </div>
        </div>
        <textarea class="theme-editor-textarea" id="teTextarea" spellcheck="false"></textarea>
      </div>`;

    const ta = document.getElementById('teTextarea');
    const statusEl = document.getElementById('teStatus');
    const saveBtn = document.getElementById('teSave');
    const resetBtn = document.getElementById('teReset');

    ta.value = initialContent;
    autoResize();

    let isDirty = false;
    let statusTimer = null;

    function markDirty() {
      isDirty = true;
      clearTimeout(statusTimer);
      statusTimer = setTimeout(function () {
        statusEl.textContent = '未保存';
      }, 300);
    }

    function autoResize() {
      ta.style.height = 'auto';
      void ta.offsetHeight;
      ta.style.height = ta.scrollHeight + 'px';
    }

    ta.addEventListener('input', function () {
      autoResize();
      markDirty();
    });

    // Tab 键插入空格。缩进宽度取自用户偏好 tab_size。
    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Tab') {
        e.preventDefault();
        const cu = fw.getCurrentUser && fw.getCurrentUser();
        const tabSize = (cu && cu.tab_size) || 2;
        const indent = new Array(tabSize + 1).join(' ');
        const start = this.selectionStart;
        const end = this.selectionEnd;
        this.value = this.value.slice(0, start) + indent + this.value.slice(end);
        this.selectionStart = this.selectionEnd = start + indent.length;
        autoResize();
        markDirty();
      }
    });

    // Ctrl+S / Cmd+S 保存
    ta.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        save();
      }
    });

    resetBtn.addEventListener('click', async function () {
      if (!isDirty) return;
      if (!(await fw.ui.confirm('放弃未保存的修改？', { type: 'warn' }))) return;
      ta.value = initialContent;
      isDirty = false;
      statusEl.textContent = '已重置';
      autoResize();
    });

    async function save() {
      saveBtn.disabled = true;
      saveBtn.textContent = '保存中…';
      statusEl.textContent = '';

      try {
        const r = await fetch('/api/meta/theme-content', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: cssPath, content: ta.value }),
        });
        const data = await r.json();
        if (r.ok && data.success) {
          isDirty = false;
          statusEl.textContent = '已保存';
          await fw.ui.alert(
            '已保存。\n\nCloudflare Pages 正在重新部署，约 1 分钟后刷新页面即可看到效果。',
            { type: 'success' },
          );
        } else {
          await fw.ui.alert('保存失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
        }
      } catch (e) {
        await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = '保存';
      }
    }

    saveBtn.addEventListener('click', save);

    // 有未保存修改时离开页面，浏览器弹出确认
    window.addEventListener('beforeunload', function (e) {
      if (isDirty) e.preventDefault();
    });
  }
})();
