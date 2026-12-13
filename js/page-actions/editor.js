// 子模块：页面内简易编辑器（可改正文区段）
// 挂载于 window.fw.pageActions.editor
// 依赖 ctx：container / pagePath / closeAllBlocks / record
//
// ---------------------------------------------------------------
// 为什么是「只改正文区段」
// ---------------------------------------------------------------
// 这里曾经有一版内置 CodeMirror 编辑器能改整个文件，它在 SPA 里反复出
// 问题，最终被移除。三个原因是：
//
//   1. 滚动区高度：编辑器要自己算高度，和多面板切换打架
//   2. 样式加载：CodeMirror 的 CSS 与站点暗色板式互相覆盖
//   3. 骨架锁行：整个文件可编辑时，要给页头页脚那些行"上锁"，
//      锁行的实现随骨架改动而失效
//
// 这一版把第 3 条从根上去掉，而不是换个方式再锁：
//
//   编辑器里**只有 EDIT_START / EDIT_END 之间的内容**。
//   骨架根本不出现在编辑器里，所以不需要锁，也不可能被改坏。
//   保存时把新正文拼回原骨架再提交。
//
// 第 1、2 条靠「懒加载 + 固定高度 + 样式收进容器」解决：
// CodeMirror 只在第一次展开时加载，容器有明确高度，CSS 用 scoped 前缀。
// ---------------------------------------------------------------

(function () {
  'use strict';
  window.fw = window.fw || {};
  window.fw.pageActions = window.fw.pageActions || {};

  // 骨架标记。与桌面应用的骨架保护用同一对标记。
  const RE_EDIT = /(<!--\s*EDIT_START\s*-->)([\s\S]*?)(<!--\s*EDIT_END\s*-->)/;
  const RE_STYLE = /(<!--\s*STYLE_START\s*-->)([\s\S]*?)(<!--\s*STYLE_END\s*-->)/;

  const CM_JS = '/js/vendor/codemirror-all.min.js';
  const CM_CSS = '/css/codemirror/codemirror.min.css';

  // 表单一类的草稿没有 EDIT 标记？那是骨架异常，直接告诉用户而不是猜。
  function splitSkeleton(full) {
    const m = full.match(RE_EDIT);
    if (!m) return null;
    return {
      head: full.slice(0, m.index) + m[1],
      body: m[2],
      tail: m[3] + full.slice(m.index + m[0].length),
    };
  }

  function joinSkeleton(parts, body) {
    return parts.head + '\n' + body.replace(/^\n+|\s+$/g, '') + '\n        ' + parts.tail;
  }

  // 资源只加载一次。失败要能重试，所以失败时不缓存 Promise。
  let cmLoading = null;
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = function () {
        reject(new Error('无法加载 ' + src));
      };
      document.head.appendChild(s);
    });
  }

  function loadStyle(href) {
    if (document.querySelector('link[data-cm-style]')) return;
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = href;
    l.setAttribute('data-cm-style', '1');
    document.head.appendChild(l);
  }

  function ensureCodeMirror() {
    if (window.CodeMirror) return Promise.resolve(window.CodeMirror);
    if (cmLoading) return cmLoading;

    loadStyle(CM_CSS);
    cmLoading = loadScript(CM_JS)
      .then(function () {
        if (!window.CodeMirror) throw new Error('CodeMirror 未挂载到 window');
        return window.CodeMirror;
      })
      .catch(function (e) {
        // 允许下次重试
        cmLoading = null;
        throw e;
      });
    return cmLoading;
  }

  function register(ctx) {
    const fw = window.fw;
    const pagePath = ctx.pagePath;
    const closeAllBlocks = ctx.closeAllBlocks;

    // 只对草稿开放。正式页面的正文改动走「在沙盒站内编辑」建副本。
    if (!/^\/drafts\//.test(pagePath)) return;

    const block = document.getElementById('paEditorBlock');
    if (!block) return;

    const btnEditSource = document.getElementById('paEditSource');
    const statusEl = document.getElementById('paEditorStatus');
    const saveBtn = document.getElementById('paEditorSave');
    const resetBtn = document.getElementById('paEditorReset');
    const closeBtn = document.getElementById('paEditorClose');
    const host = document.getElementById('paEditorHost');

    if (!btnEditSource || !host) return;

    // 统一成「不带前导斜杠、不带查询串」的形式：接口的 isValidDraftPath
    // 只认 drafts/xxx.html，带上 ?query 或开头的 / 都会判成「路径不合法」。
    const draftPath = pagePath.replace(/[?#].*$/, '').replace(/^\//, '');

    // 板式展示页由系统生成，后端明确禁止编辑；这里提前挡掉，免得用户点开
    // 才看到一个看不懂的 403。
    if (/^drafts\/theme_[a-z0-9-]+\.html$/i.test(draftPath)) return;

    let cm = null;
    let parts = null; // 骨架的 head / body / tail
    let original = ''; // 打开时的正文，用于「还原」和 dirty 判断
    let loading = false;

    const isDirty = () => cm && cm.getValue() !== original;

    // 编辑器还没加载出来之前，「保存」「还原」都该是灰的。
    // 面板一展开就会重新算一遍，这里只是兜住初始状态。
    if (saveBtn) saveBtn.disabled = true;
    if (resetBtn) resetBtn.disabled = true;

    function setStatus(text, kind) {
      if (!statusEl) return;
      statusEl.textContent = text;
      statusEl.className = 'page-editor-status' + (kind ? ' ' + kind : '');
    }

    function updateButtons() {
      if (saveBtn) saveBtn.disabled = !cm;
      if (resetBtn) resetBtn.disabled = !cm || !isDirty();
    }

    async function open() {
      if (loading) return;
      loading = true;
      setStatus('正在加载…');

      try {
        const r = await fetch('/api/draft/content?path=' + encodeURIComponent(draftPath), {
          credentials: 'same-origin',
        });
        const data = await r.json().catch(function () {
          return null;
        });

        if (!r.ok) {
          throw new Error((data && data.error) || 'HTTP ' + r.status);
        }
        if (!data || typeof data.content !== 'string') {
          throw new Error('草稿内容格式不对');
        }

        parts = splitSkeleton(data.content);
        if (!parts) {
          throw new Error('这份草稿里找不到 EDIT 标记，无法安全编辑正文');
        }
        original = parts.body.replace(/^\n+|\s+$/g, '');

        const CM = await ensureCodeMirror();

        // 已经建过实例就复用，不重复 new
        if (cm) {
          cm.setValue(original);
        } else {
          cm = CM(host, {
            value: original,
            mode: 'htmlmixed',
            theme: 'default',
            lineNumbers: true,
            lineWrapping: true,
            matchBrackets: true,
            autoCloseBrackets: true,
            indentUnit: 2,
            tabSize: 2,
            viewportMargin: 12, // 不整篇高度计算，滚动由容器负责
          });
          cm.on('change', function () {
            setStatus(isDirty() ? '有未保存的修改' : '未修改');
            updateButtons();
          });
          // Ctrl+S / Cmd+S 保存
          cm.setOption('extraKeys', {
            'Ctrl-S': function () {
              save();
            },
            'Cmd-S': function () {
              save();
            },
          });
        }

        // CodeMirror 在隐藏容器里创建时量不到尺寸，展开后必须刷一次。
        setTimeout(function () {
          if (cm) cm.refresh();
        }, 0);

        setStatus('未修改');
        updateButtons();
      } catch (e) {
        setStatus('加载失败：' + (e.message || e), 'error');
        host.textContent = '加载失败：' + (e.message || e);
      } finally {
        loading = false;
      }
    }

    async function save() {
      if (!cm || !parts) return;
      if (!isDirty()) {
        setStatus('没有需要保存的修改');
        return;
      }

      saveBtn.disabled = true;
      saveBtn.textContent = '保存中…';
      setStatus('正在保存…');

      try {
        const body = cm.getValue();
        const full = joinSkeleton(parts, body);

        const r = await fetch('/api/draft/content', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          // 用规范化后的路径，与后端 isValidDraftPath 的约定一致
          body: JSON.stringify({ path: draftPath, content: full }),
        });
        const data = await r.json().catch(function () {
          return null;
        });

        if (!r.ok) {
          // 409 = 乐观锁冲突，别人改过同一份草稿
          if (r.status === 409) {
            setStatus((data && data.error) || '草稿已被他人修改', 'error');
            await fw.ui.alert(
              ((data && data.error) || '草稿已被他人修改') + '\n\n请关掉编辑器重新打开，获取最新版本。',
              { type: 'warn' },
            );
            return;
          }
          throw new Error((data && data.error) || 'HTTP ' + r.status);
        }

        original = cm.getValue();
        const withdrawn = data && data.withdrawnReview;
        setStatus('已保存' + (withdrawn ? '（顺带撤回了待审记录）' : ''), 'ok');
        updateButtons();

        if (withdrawn) {
          await fw.ui.alert(
            '保存成功。\n\n这份草稿之前在等待审核，按规则保存会自动撤回那次提交。\n改完记得重新点「提交审核」。',
            { type: 'warn' },
          );
        }
      } catch (e) {
        setStatus('保存失败：' + (e.message || e), 'error');
        fw.ui.alert('保存失败：' + (e.message || e), { type: 'error' });
      } finally {
        saveBtn.textContent = '保存';
        saveBtn.disabled = !cm;
      }
    }

    // ---- 事件 ----

    btnEditSource.addEventListener('click', async function () {
      const willOpen = block.hidden;
      closeAllBlocks('paEditorBlock');
      block.hidden = !willOpen;
      if (!willOpen) return;

      if (cm) {
        // 再次打开：容器刚由隐藏变可见，必须 refresh
        setTimeout(function () {
          cm.refresh();
        }, 0);
        return;
      }
      await open();
    });

    if (saveBtn) {
      saveBtn.addEventListener('click', function () {
        save();
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', async function () {
        if (!cm || !isDirty()) return;
        const ok = await fw.ui.confirm('放弃这次修改，回到打开时的内容？', { type: 'warn' });
        if (!ok) return;
        cm.setValue(original);
        setStatus('已还原');
        updateButtons();
      });
    }

    if (closeBtn) {
      closeBtn.addEventListener('click', async function () {
        if (isDirty()) {
          const ok = await fw.ui.confirm('正文还没保存，确定关闭吗？', { type: 'warn' });
          if (!ok) return;
        }
        block.hidden = true;
      });
    }
  }

  window.fw.pageActions.editor = { register: register };
})();
