// 子模块：源代码展示与编辑
// 挂载于 window.fw.pageActions.source
// 依赖 ctx：container / pagePath / closeAllBlocks
// 说明：paSourceBlock 由主入口模板渲染，本模块直接复用；
//       paSourceEditPanel 仅草稿页使用，由本模块创建
//       如果用户关闭了 show_frame，则只加载区段内容（不包含外框骨架）

(function () {
  'use strict';
  window.fw = window.fw || {};
  window.fw.pageActions = window.fw.pageActions || {};

  function register(ctx) {
    const fw = window.fw;
    const container = ctx.container;
    const pagePath = ctx.pagePath;
    const closeAllBlocks = ctx.closeAllBlocks;

    const btnSource = document.getElementById('paSource');
    const btnEdit = document.getElementById('paSourceEdit');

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
      btnSource.addEventListener('click', async function () {
        const willOpen = sourceBlock.hidden;
        closeAllBlocks('paSourceBlock');
        if (!willOpen) {
          sourceBlock.hidden = true;
          return;
        }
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
      sourceCopy.addEventListener('click', function () {
        const text = sourcePre.textContent || '';
        if (!text || text === '正在加载…') {
          fw.ui.alert('暂无内容可复制', { type: 'warn' });
          return;
        }
        fw.util
          .copyText(text)
          .then(() => {
            sourceCopy.textContent = '已复制';
            setTimeout(() => {
              sourceCopy.textContent = '复制';
            }, 1500);
          })
          .catch(() => {
            fw.ui.alert('复制失败，请手动选中复制', { type: 'error' });
          });
      });
    }

    if (sourceClose) {
      sourceClose.addEventListener('click', function () {
        sourceBlock.hidden = true;
      });
    }

    // ============================================================
    // 2. 高级编辑器面板（仅草稿页）
    // ============================================================

    if (!btnEdit) return;

    // 常量定义
    const STYLE_START_MARK = '<!-- STYLE_START -->';
    const STYLE_END_MARK = '<!-- STYLE_END -->';
    const EDIT_START_MARK = '<!-- EDIT_START -->';
    const EDIT_END_MARK = '<!-- EDIT_END -->';

    // 创建面板 DOM
    const panel = document.createElement('div');
    panel.className = 'page-source-edit-panel';
    panel.id = 'paSourceEditPanel';
    panel.hidden = true;
    panel.innerHTML = `
      <div class="page-source-edit-header">
        <span class="page-source-edit-title">轻量编辑 · ${fw.esc(pagePath)}</span>
        <div class="page-source-edit-actions">
          <button type="button" class="page-source-edit-btn" id="paSourceEditFormat">格式化</button>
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
    const formatBtn = document.getElementById('paSourceEditFormat');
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
    let isLoaded = false;
    let isDirty = false;
    let statusTimer = null;
    let previewOpen = false;
    let previewTimer = null;
    let autosaveTimer = null;
    let pendingLocalContent = null;
    let cachedSkeleton = '';

    // 当前用户（用于读取 tab_size 等偏好）。可能为 null。
    const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();

    // 编辑器固定按「显示框架」工作：始终加载完整 HTML。
    //
    // 原先有「只加载 STYLE / EDIT 区段」的骨架模式（用户可在设置里关闭
    // 页面框架显示）。两种模式维护成本高，且骨架模式下看不到完整结构、
    // 容易误改，该设置已移除。历史数据里的 show_frame = 0 会被忽略。

    // ====== 本地缓存 ======
    const LOCAL_KEY = 'fw:source_edit:' + pagePath;

    function readLocal() {
      try {
        const raw = localStorage.getItem(LOCAL_KEY);
        if (!raw) return null;
        return JSON.parse(raw);
      } catch (e) {
        return null;
      }
    }

    function clearLocal() {
      try {
        localStorage.removeItem(LOCAL_KEY);
      } catch (e) {}
      statAutoSave.textContent = '';
    }

    function saveLocal() {
      if (!isDirty) return;
      try {
        localStorage.setItem(
          LOCAL_KEY,
          JSON.stringify({
            content: getValue(),
            ts: Date.now(),
          }),
        );
        statAutoSave.textContent = '已自动保存本地';
      } catch (e) {}
    }

    function formatTs(ts) {
      const d = new Date(ts);
      const pad = (n) => String(n).padStart(2, '0');
      return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }

    // ====== 动态加载依赖 ======
    // CodeMirror 的官方样式表加载。
    //
    // 文件实际放在 css/codemirror/ 下（codemirror.min.css、dialog.css、
    // foldgutter.min.css、show-hint.min.css），但代码里一直写成
    // /js/vendor/codemirror/，导致 4 个 CSS 全部 404。
    //
    // 后果：CodeMirror 的 DOM 建起来了、文字也在里面，但没有样式时
    // 行高与布局塌陷，表现为「Ctrl+F 能搜到内容，但屏幕上一个字都看不见」。
    //
    // 这里同时保留一份内联兜底：即使外链 CSS 因网络原因失败，
    // 编辑器至少还能看见文字、能编辑。
    function loadCmCss() {
      const files = [
        '/css/codemirror/codemirror.min.css',
        '/css/codemirror/dialog.css',
        '/css/codemirror/foldgutter.min.css',
        '/css/codemirror/show-hint.min.css',
      ];

      files.forEach(function (href) {
        if (document.querySelector('link[data-cm-css="' + href + '"]')) return;
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        link.setAttribute('data-cm-css', href);
        document.head.appendChild(link);
      });

      injectBaseCss();
    }

    // 兜底样式：只保证「能看见、能滚动、能选中」。
    // 放在官方 CSS 之后注入，靠选择器权重让官方样式优先——
    // 这里只补官方 CSS 没覆盖到的极端情况（外链加载失败）。
    function injectBaseCss() {
      const styleId = 'cm-base-style';
      if (document.getElementById(styleId)) return;

      const css = `
.CodeMirror{position:relative;overflow:hidden;height:100%;font-family:var(--font-mono,monospace);line-height:1.6;background:#1e1e1e;color:#d4d4d4}
.CodeMirror-scroll{overflow:auto;height:100%;position:relative;outline:none;cursor:text}
.CodeMirror-sizer{position:relative;border-right:1px solid transparent;min-height:1px}
.CodeMirror-lines{padding:8px 0;min-height:1px;cursor:text}
.CodeMirror pre.CodeMirror-line{padding:0 8px;margin:0;white-space:pre;word-wrap:normal;line-height:inherit;color:inherit;background:transparent;font-family:inherit;font-size:inherit;border-radius:0;border-width:0}
.CodeMirror-gutters{position:absolute;left:0;top:0;min-height:100%;z-index:3;background:#1e1e1e;border-right:1px solid #333}
.CodeMirror-gutter{white-space:normal;height:100%;display:inline-block;vertical-align:top;margin-bottom:-30px}
.CodeMirror-gutter-wrapper{position:absolute;z-index:4;background:none!important;border:none!important}
.CodeMirror-linenumber{padding:0 8px 0 5px;min-width:20px;text-align:right;white-space:nowrap;color:#858585}
.CodeMirror-cursor{border-left:2px solid #d4d4d4;border-right:none;width:0}
.CodeMirror-measure{position:absolute;width:100%;height:0;overflow:hidden;visibility:hidden}
.CodeMirror-focused .CodeMirror-cursor{visibility:visible}
.CodeMirror-selected{background:#264f78!important}
.CodeMirror-activeline-background{background:rgba(255,255,255,.04)}
.CodeMirror-foldgutter{width:16px}
.CodeMirror-foldgutter-open,.CodeMirror-foldgutter-folded{cursor:pointer}
.CodeMirror-matchingbracket{outline:1px solid #888}
`;

      const st = document.createElement('style');
      st.id = styleId;
      st.textContent = css;
      document.head.appendChild(st);
    }

    function loadDependencies() {
      return new Promise((resolve, reject) => {
        // 前置检查：库已存在时快速返回，但**必须先加载样式**。
        //
        // 原来的第一行是
        //   if (window.CodeMirror && window.html_beautify) return resolve();
        // 而样式加载写在它后面。只要库已经加载过（第二次打开面板、
        // 或页面预置了脚本），函数直接返回，样式永远进不来，
        // CodeMirror 就成了「有 DOM、无样式」——文字在页面里
        // （Ctrl+F 能搜到）但行高塌陷、一个字都看不见。
        loadCmCss();

        if (window.CodeMirror && window.html_beautify) return resolve();

        // 1. 加载所需的 CSS（已由 loadCmCss 完成，这里不再重复）

        // 2. 加载核心 JS
        // 3. 两个库都加载完后确认全局变量就位
        //
        // 关键：window.CodeMirror / window.html_beautify 由这两个脚本挂载。
        // 如果页面里已经有同名 <script> 标签（比如上一次打开面板时插入的），
        // 这里会走 setInterval 轮询分支。
        //
        // 之前用 Promise.all + .catch(reject) 时，日志只显示 [null,null]：
        // 那是两个 Promise 各自的 reject 值被 Promise.all 合并后的形态，
        // 完全看不出是哪个文件、为什么失败。这里改为逐个报错。
        const loadScript = (src, id, globalName) => {
          return new Promise((res, rej) => {
            const existing = document.getElementById(id);

            if (existing) {
              // 已有标签：只要全局变量在就立刻成功，否则最多等 3 秒。
              // 原来等 10 秒，用户感觉像卡住。
              if (window[globalName]) return res();
              let waited = 0;
              const timer = setInterval(function () {
                waited += 100;
                if (window[globalName]) {
                  clearInterval(timer);
                  res();
                  return;
                }
                if (waited >= 3000) {
                  clearInterval(timer);
                  rej(
                    new Error(
                      '已存在 <script id="' +
                        id +
                        '"> 但 3 秒内 window.' +
                        globalName +
                        ' 仍未就绪（当前类型：' +
                        typeof window[globalName] +
                        '）',
                    ),
                  );
                }
              }, 100);
              return;
            }

            const s = document.createElement('script');
            s.id = id;
            s.src = src;
            s.onload = function () {
              if (window[globalName]) {
                res();
              } else {
                rej(
                  new Error(
                    src +
                      ' 下载完成但未挂载 window.' +
                      globalName +
                      '（当前类型：' +
                      typeof window[globalName] +
                      '）',
                  ),
                );
              }
            };
            s.onerror = function () {
              rej(new Error('脚本请求失败（404 或被拦截）: ' + src));
            };
            document.body.appendChild(s);
          });
        };

        // 不用 Promise.all：它把两个失败值合并成 [null,null]，无法定位。
        // 顺序 await 更慢一点，但错误信息精确。
        (async function () {
          try {
            await loadScript('/js/vendor/codemirror-all.min.js', 'cm-script', 'CodeMirror');
            await loadScript('/js/vendor/beautify-html.min.js', 'beautify-script', 'html_beautify');
            resolve();
          } catch (e) {
            reject(e);
          }
        })();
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

      if (st !== null) html = replaceSec(html, STYLE_START_MARK, STYLE_END_MARK, st);
      if (ed !== null) html = replaceSec(html, EDIT_START_MARK, EDIT_END_MARK, ed);

      const injectScript = `
        <script>
          document.addEventListener('click', function(e) {
            const a = e.target.closest('a');
            if (a && a.getAttribute('href') && !a.getAttribute('href').startsWith('#')) {
              e.preventDefault();
              alert('不要在预览模式里点击链接喵，点击链接不会进行跳转喵~');
            }
          });
        <\/script>
      `;
      html = html.replace('</body>', injectScript + '</body>');
      return html;
    }

    function refreshPreview() {
      if (!previewOpen) return;
      const html = buildPreviewHtml();
      if (!html) {
        previewFrame.srcdoc = '<p style="padding:20px;color:#888;">无法预览</p>';
        return;
      }
      previewFrame.srcdoc = html;
    }

    function schedulePreview() {
      if (!previewOpen) return;
      clearTimeout(previewTimer);
      previewTimer = setTimeout(refreshPreview, 600);
    }

    // ====== 编辑器状态更新 ======
    function markDirty() {
      isDirty = true;
      clearTimeout(statusTimer);
      statusTimer = setTimeout(function () {
        statusEl.textContent = '未保存';
      }, 300);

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
      return cm ? cm.getValue() : fallbackTa ? fallbackTa.value : '';
    }

    // 当前锁定行的 markText 句柄，重算时先清空
    let lockedMarks = [];

    function setValue(val) {
      if (cm) {
        cm.setValue(val);
        // 整篇替换后锁定范围要重算（行号全变了）
        applyLockedLines();
      } else if (fallbackTa) {
        fallbackTa.value = val;
      }
    }

    // ====== 骨架锁定 ======
    //
    // 这几行不允许编辑：
    //   <!DOCTYPE html>
    //   <html ...> / </html>
    //   <!-- STYLE_START --> / <!-- STYLE_END -->
    //   <!-- EDIT_START -->  / <!-- EDIT_END -->
    //
    // 为什么必须锁：这些行定义了页面骨架与正文边界。删掉标记后，
    // 保存时无法按区段拼接，只能整篇覆盖——页面的 head、侧栏、页脚
    // 会一起消失。与其事后拦截，不如根本不让人改。
    //
    // 实现方式：
    //   1. beforeChange 拦下落在锁定行上的修改（含删除、粘贴、拖拽）
    //   2. 用 markText 标记为 cm-locked，视觉上灰掉
    //   3. 初始化 / setValue 之后重新计算锁定范围

    // 判断某一行是否为锁定行
    function isLockedLine(text) {
      const t = String(text || '').trim();
      if (!t) return false;
      if (/^<!DOCTYPE\s+html>/i.test(t)) return true;
      if (/^<html[\s>]/i.test(t) || /^<\/html>$/i.test(t)) return true;
      if (/^<!--\s*STYLE_(START|END)\s*-->$/i.test(t)) return true;
      if (/^<!--\s*EDIT_(START|END)\s*-->$/i.test(t)) return true;
      return false;
    }

    // 重新计算并标记锁定行
    function applyLockedLines() {
      if (!cm) return;

      // 清掉旧的标记
      lockedMarks.forEach(function (m) {
        m.clear();
      });
      lockedMarks = [];

      const total = cm.lineCount();
      let lockedCount = 0;
      const detected = [];
      for (let i = 0; i < total; i++) {
        const text = cm.getLine(i);
        if (!isLockedLine(text)) continue;
        lockedCount++;
        detected.push(i + 1);
        lockedMarks.push(
          cm.markText(
            { line: i, ch: 0 },
            { line: i, ch: text.length },
            {
              className: 'cm-locked',
              // 用 readOnly 做硬锁：CodeMirror 会直接拒绝落在该区间的
              // 任何输入，比 beforeChange 可靠（后者在某些编辑路径上
              // 不会触发，比如 IME 输入、拖拽文本）。
              //
              // inclusiveLeft: 光标不能停在行首之前
              // inclusiveRight: 光标不能停在行尾之后（防止在行尾回车把
              //   新行插进锁定行内部）。代价是无法在行尾按回车——正文
              //   要写在标记之间的空行里。
              readOnly: true,
              inclusiveLeft: true,
              inclusiveRight: true,
              atomic: false,
            },
          ),
        );
      }

      // 诊断：把锁定结果打到控制台。若 lockedCount 为 0，
      // 说明 isLockedLine 没匹配上（或 cm.getLine 取到的是空）。
      console.info(
        '[锁定] 共 ' +
          total +
          ' 行，锁定 ' +
          lockedCount +
          ' 行' +
          (detected.length ? '（第 ' + detected.join(',') + ' 行）' : ''),
      );
    }

    // ====== 初始化编辑器 ======
    function initEditor(initialContent) {
      const tabSize = (cu && cu.tab_size) || 2;

      if (window.CodeMirror) {
        editorBox.innerHTML = '';
        cm = window.CodeMirror(editorBox, {
          value: initialContent,
          mode: 'htmlmixed',
          lineNumbers: true,
          matchBrackets: true,
          autoCloseTags: true,
          foldGutter: true,
          gutters: ['CodeMirror-linenumbers', 'CodeMirror-foldgutter'],
          matchTags: { bothTags: true },
          styleActiveLine: true,
          indentUnit: tabSize,
          tabSize: tabSize,
          indentWithTabs: false,
          lineWrapping: false,
          // viewportMargin 不设 Infinity。
          //
          // Infinity 会让 CodeMirror 把所有行一次性渲染出来，高度随之
          // 变成内容总高，配合外层 flex 就是页面无限延伸。默认值 10
          // 只渲染视口内可见的行，配合固定高度才能正常滚动。
          viewportMargin: 10,
          // 拦截 F11 全屏按键，不再生效
          extraKeys: {
            F11: function () {
              return;
            },
          },
        });

        cm.on('change', onEditorChanged);

        // 拦截落在锁定行上的任何修改。
        //
        // 规则很简单：**只要改动触及锁定行的字符，就整批取消**。
        // 不做「行尾回车放行」这类例外——那会让规则变得难解释，
        // 也留下绕过口子。
        //
        // 那正文怎么输入？靠模板在两个标记之间预置空行：
        //     <!-- EDIT_START -->
        //     （这里空一行，光标可以停在这）
        //     <!-- EDIT_END -->
        // 空行本身不是锁定行，可以自由输入、也能继续回车加行。
        cm.on('beforeChange', function (instance, change) {
          const from = change.from;
          const to = change.to;

          let blocked = false;

          if (from.line === to.line && from.ch === to.ch) {
            // 插入：插入点只要落在锁定行上就拦，包括行尾。
            // 不设「行尾回车放行」的例外——正文能写进去靠的是模板在
            // 两个标记之间预留的空行（那不是锁定行）。
            if (isLockedLine(instance.getLine(from.line))) {
              blocked = true;
            }
          } else {
            // 删除/替换：覆盖到任一锁定行的字符就拦
            for (let i = from.line; i <= to.line; i++) {
              const lineText = instance.getLine(i);
              if (!isLockedLine(lineText)) continue;

              const startCh = i === from.line ? from.ch : 0;
              const endCh = i === to.line ? to.ch : lineText.length;
              if (endCh > startCh) {
                blocked = true;
                break;
              }
            }
          }

          if (!blocked) return;

          change.cancel();
          statusEl.textContent = '该行已锁定';
          setTimeout(function () {
            if (statusEl.textContent === '该行已锁定') statusEl.textContent = '';
          }, 2000);
        });

        // 初始内容应用锁定标记
        setTimeout(applyLockedLines, 0);

        // 尺寸完全交给 CSS。
        //
        // 这里曾调 cm.setSize('100%', '500px') 和 cm.setSize('100%', '100%')：
        //   - 像素高度与 CSS 的 flex/高度规则互相打架，滚动区会算成 0 高；
        //   - 百分比高度在父级没有确定高度时退化成 auto，配合
        //     viewportMargin 会让页面无限撑长。
        //
        // 现在容器由 CSS 给了明确高度（60vh，420–720px），CodeMirror
        // 只需在布局稳定后 refresh 一次，让它重新测量可视区域。
        setTimeout(() => {
          if (!cm) return;
          cm.refresh();
        }, 100);
        setTimeout(() => {
          if (!cm) return;
          cm.refresh();
        }, 400);
      } else {
        editorBox.innerHTML =
          '<textarea class="page-source-edit-textarea" id="paSourceEditTextarea" spellcheck="false"></textarea>';
        fallbackTa = document.getElementById('paSourceEditTextarea');
        fallbackTa.value = initialContent;

        fallbackTa.addEventListener('input', onEditorChanged);
        fallbackTa.addEventListener('keydown', function (e) {
          if (e.key === 'Tab') {
            e.preventDefault();
            const indent = new Array(tabSize + 1).join(' ');
            const s = this.selectionStart,
              en = this.selectionEnd;
            this.value = this.value.slice(0, s) + indent + this.value.slice(en);
            this.selectionStart = this.selectionEnd = s + indent.length;
            onEditorChanged();
          }
          if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
            e.preventDefault();
            save();
          }
        });
        fallbackTa.style.height = 'auto';
        fallbackTa.style.height = fallbackTa.scrollHeight + 'px';
      }

      if (window.ResizeObserver) {
        const ro = new ResizeObserver(() => {
          if (cm) cm.refresh();
        });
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

      statusEl.textContent = '加载编辑器…';

      const [loadErr, contentRes] = await Promise.all([
        loadDependencies().catch((e) => e),
        fetch('/api/page-content?path=' + encodeURIComponent(pagePath), {
          credentials: 'same-origin',
        })
          .then((r) => r.json())
          .catch((e) => ({ error: e.message })),
      ]);

      if (loadErr) {
        // loadErr 可能是 Error、字符串或其他值。之前直接打 loadErr.message
        // 会得到 undefined（跨域 onerror 的 message 常为空），看起来像没有
        // 任何信息。这里把各种形态都展开。
        const reason =
          loadErr instanceof Error
            ? loadErr.message || loadErr.stack || String(loadErr)
            : typeof loadErr === 'string'
              ? loadErr
              : JSON.stringify(loadErr);
        console.warn('[编辑器] 加载失败，降级到 textarea。原因:', reason);
        console.warn(
          '[编辑器] 当前环境: CodeMirror=' +
            typeof window.CodeMirror +
            ', html_beautify=' +
            typeof window.html_beautify,
        );
        statusEl.textContent = '降级模式';
      }

      if (!contentRes || typeof contentRes.content !== 'string') {
        statusEl.textContent = '加载内容失败';
        return;
      }

      cachedSkeleton = contentRes.content;

      // 始终加载完整 HTML。原先还有一条「只拼 STYLE / EDIT 区段」的分支，
      // 随「页面框架显示」设置一起移除了。
      const serverContent = contentRes.content;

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

      setTimeout(() => {
        if (cm) cm.refresh();
      }, 100);
      setTimeout(() => {
        if (cm) cm.refresh();
      }, 500);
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

        // 保存策略：只按区段提交，不存在「整篇覆盖」这条路径。
        //
        // 编辑器里已经把 <!DOCTYPE>、<html>、</html> 和四个标记行锁死
        // （见 isLockedLine / beforeChange），所以正常情况下这四个标记
        // 一定在。万一被绕过（比如扩展改 DOM、或粘贴绕过了 beforeChange），
        // 这里再兜一次底：标记缺失就拒绝保存。
        //
        // 不提供整篇提交的原因：页面的 head、侧栏、页脚由服务端渲染，
        // 整篇覆盖会把它们一并抹掉。要重写整个页面应该走「发布」流程，
        // 而不是在草稿编辑器里做。
        function extract(s, e) {
          const a = text.indexOf(s);
          if (a === -1) return null;
          const b = text.indexOf(e, a + s.length);
          if (b === -1) return null;
          return text.slice(a + s.length, b);
        }
        const st = extract(STYLE_START_MARK, STYLE_END_MARK);
        const ed = extract(EDIT_START_MARK, EDIT_END_MARK);

        const lost = [];
        if (st === null) lost.push('<!-- STYLE_START --> … <!-- STYLE_END -->');
        if (ed === null) lost.push('<!-- EDIT_START --> … <!-- EDIT_END -->');

        if (lost.length) {
          isDirty = true;
          saveBtn.disabled = false;
          saveBtn.textContent = '保存';
          statusEl.textContent = '缺少标记';

          await window.fw.ui.alert(
            '保存被拒绝：缺少页面标记。\n\n' +
              lost.join('\n') +
              '\n\n这些标记界定了可编辑范围，标记外的骨架（head、侧栏、页脚）' +
              '不允许通过编辑器修改。\n\n' +
              '这些行在编辑器里已被锁定、正常改不动。如果你看到了这个提示，' +
              '说明内容被外部程序破坏了（比如浏览器扩展）。\n\n' +
              '请点击「关闭」后重新打开草稿以恢复原文。',
            { type: 'error' },
          );
          return;
        }

        payload.style = st;
        payload.editable = ed;

        const r = await fetch('/api/page-content', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        if (r.status === 409) {
          isDirty = true; // 标记为脏数据，防止用户关闭
          saveBtn.disabled = false;
          saveBtn.textContent = '保存';
          statusEl.textContent = '保存冲突';

          const msg =
            '保存失败：页面已被他人修改。\n\n' +
            '为了防止覆盖别人的心血，请点击「复制代码」备份你当前的内容，然后刷新页面获取最新版本。';
          await window.fw.ui.alert(msg, { type: 'warn' });
          return;
        }

        const data = await r.json();

        if (r.ok && data.success) {
          isDirty = false;
          clearLocal();
          statusEl.textContent = '已保存';

          let msg = '已保存。\n\nCloudflare Pages 正在重新部署，约 1 分钟后刷新页面即可看到。';
          if (data.withdrawnReview) {
            msg +=
              '\n\n⚠ 该草稿原本在审核中。因为你的修改，审核已被自动撤回。\n\n改完后请重新提交审核。';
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

    formatBtn.addEventListener('click', function () {
      if (!window.html_beautify) {
        fw.ui.alert('格式化组件未加载', { type: 'warn' });
        return;
      }
      try {
        const options = {
          indent_size: (cu && cu.tab_size) || 2,
          indent_char: ' ',
          max_char: 0,
          unformatted: [],
          content_unformatted: ['pre', 'textarea'],
        };
        const formatted = window.html_beautify(getValue(), options);
        setValue(formatted);
        onEditorChanged();
        statusEl.textContent = '已格式化';
      } catch (e) {
        fw.ui.alert('格式化失败：' + e.message, { type: 'error' });
      }
    });

    previewBtn.addEventListener('click', function () {
      previewOpen = !previewOpen;
      previewBox.hidden = !previewOpen;
      previewBtn.textContent = previewOpen ? '关闭预览' : '预览';
      previewBtn.classList.toggle('active', previewOpen);
      if (previewOpen) refreshPreview();
      requestAnimationFrame(() => {
        if (cm) cm.refresh();
      });
    });

    recoveryRestore.addEventListener('click', function () {
      if (!pendingLocalContent) return;
      setValue(pendingLocalContent.content);
      updateStats();
      markDirty();
      schedulePreview();
      recoveryBox.hidden = true;
      pendingLocalContent = null;
      statusEl.textContent = '已恢复本地内容（未保存）';
    });

    recoveryDiscard.addEventListener('click', function () {
      clearLocal();
      recoveryBox.hidden = true;
      pendingLocalContent = null;
    });

    window.addEventListener('beforeunload', function (e) {
      if (!panel.hidden && isDirty) e.preventDefault();
    });
  }

  window.fw.pageActions.source = { register: register };
})();
