// 子模块：页面内简易编辑器（可改正文与样式两个区段）
// 挂载于 window.fw.pageActions.editor
// 依赖 ctx：container / pagePath / closeAllBlocks / record
//
// ---------------------------------------------------------------
// 为什么是「只改区段」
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
//   编辑器里**只有标记之间的内容**：EDIT_START/END 装正文，
//   STYLE_START/END 装样式。骨架根本不出现在编辑器里，所以不需要锁，
//   也不可能被改坏。
//
//   保存时前端只提交区段原文，由服务端读回完整文件、按标记就地替换。
//   早先那版「前端把区段拼回骨架再整篇提交」看似等价，但保护全在客户端：
//   接口是公开可调的，绕过页面直接 POST 一整份 HTML 就能抹掉骨架。区段
//   写入把这条边界挪到了服务端，客户端送来的东西再乱也只落在一对标记之间。
//
// 第 1、2 条靠「懒加载 + 固定高度 + 样式收进容器」解决：
// CodeMirror 只在第一次展开时加载，容器有明确高度，CSS 用 scoped 前缀。
// ---------------------------------------------------------------

(function () {
  'use strict';
  window.fw = window.fw || {};
  window.fw.pageActions = window.fw.pageActions || {};

  const CM_JS = '/js/vendor/codemirror-all.min.js';
  const CM_CSS = '/css/codemirror/codemirror.min.css';

  // 板式展示页（drafts/theme_xxx.html）。它的正文由系统生成、不可改，
  // 能改的是同一份板式的 drafts/xxx.css —— 所以它走另一个接口，
  // 编辑器里也只出「样式」一个区段。
  const THEME_RE = /^drafts\/theme_[a-z0-9-]+\.html$/i;

  // 两个区段。key 同时是接口字段名：POST /api/draft/content 收
  // style / editable，服务端按对应标记就地替换。
  const SECTIONS = [
    {
      key: 'editable',
      label: '正文',
      mode: 'htmlmixed',
      marker: 'EDIT',
      hint: '只写正文，页头页脚不在编辑框里。',
    },
    {
      key: 'style',
      label: '样式',
      mode: 'css',
      marker: 'STYLE',
      hint: '这段 CSS 会插进本页 <head>，只影响这一个页面。',
    },
  ];

  // 板式的样式区段提示要换一套：它不是"插进本页 head"，而是整份板式本体。
  const THEME_STYLE_HINT =
    '这是板式的样式本体。保存后全站套用该板式的页面都会跟着变，刷新即可看到效果。';

  // 区段内容里出现这些标签，会提前闭合页面骨架 —— 与后端同一条规则。
  // 前端先拦一次只为给出即时反馈，真正的门在服务端。
  const STRUCTURE_ESCAPE_RE = /<\s*\/?\s*(?:html|head|body)\b|<!doctype/i;

  function StructureEscapeError(label) {
    this.name = 'StructureEscapeError';
    this.message =
      label + '里不能出现 html / head / body 标签，它会提前闭合页面骨架。请只写这一段该有的内容。';
  }
  StructureEscapeError.prototype = Object.create(Error.prototype);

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

    // 板式展示页：正文由系统生成、后端禁止改写，但样式可以改。
    //
    // 用户在主站看到某个板式，点「在沙盒站内编辑」会被带到展示页；在那里
    // 点「编辑」应当直接落在 drafts/xxx.css 上，而不是给人一个点了没反应的
    // 按钮，也不是让人去改那份由 publishTheme 复制成正式页面的 HTML。
    const isTheme = THEME_RE.test(draftPath);

    let cm = null;
    let loading = false;

    // 板式接口会回 canEdit（作者本人或站长）。非作者打开面板时仍然能看到
    // 样式原文——CSS 本来就是公开的——但不该让人改半天才在保存时吃 403。
    // 其他草稿的权限由 /api/draft/content 自己判，这里不动。
    let canEdit = true;

    // 每个区段各自缓冲：切标签时把当前编辑框的内容存回，再装另一个区段的。
    // 打开时的原始值也留一份，用于「还原」和判断有没有真的改过。
    let current = isTheme ? 'style' : 'editable';
    const buffers = { editable: '', style: '' };
    const originals = { editable: '', style: '' };
    const boundary = { editable: false, style: false };

    function isDirty() {
      return (
        !!cm &&
        (buffers.editable !== originals.editable || buffers.style !== originals.style)
      );
    }

    // 当前区段有没有改过。状态栏按单个区段提示更准确：
    // 「正文改了、样式没改」时不该说「有未保存的修改」那么笼统。
    function sectionDirty(key) {
      return buffers[key] !== originals[key];
    }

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
      if (saveBtn) saveBtn.disabled = !cm || !canEdit;
      if (resetBtn) resetBtn.disabled = !cm || !canEdit || !isDirty();
    }

    // 区段内容首尾的空行只是标记行的排版留白，不该算成"用户写的"。
    function normalize(s) {
      return String(s == null ? '' : s).replace(/^\n+|\s+$/g, '');
    }

    function modeOf(key) {
      for (let i = 0; i < SECTIONS.length; i++) {
        if (SECTIONS[i].key === key) return SECTIONS[i].mode;
      }
      return 'htmlmixed';
    }

    function statusText() {
      const dirtyKeys = SECTIONS.filter(function (s) {
        return sectionDirty(s.key);
      }).map(function (s) {
        return s.label;
      });
      if (!dirtyKeys.length) return '未修改';
      return dirtyKeys.join('、') + '有未保存的修改';
    }

    // 把某个区段装进编辑框：先存回当前区段的改动，再换内容与语法模式。
    function applySection(key) {
      if (!cm) return;
      buffers[current] = cm.getValue();
      current = key;
      cm.setOption('mode', modeOf(key));
      cm.setValue(buffers[key]);
      setTimeout(function () {
        if (cm) cm.refresh();
      }, 0);
    }

    // 标签栏由本模块自建，不进主入口模板：它只在草稿页出现，
    // 且"哪些区段可用"要到拿到文件内容之后才知道（老草稿可能没有
    // STYLE 标记），模板阶段渲染会多出一排点了没反应的按钮。
    let tabsEl = null;
    function renderTabs() {
      if (tabsEl) return;
      tabsEl = document.createElement('div');
      tabsEl.className = 'page-editor-tabs';

      SECTIONS.forEach(function (s) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'page-editor-tab';
        b.dataset.section = s.key;
        b.textContent = s.label;
        // 没有对应标记的区段不出现，免得用户点进去保存时才发现不能写
        if (!boundary[s.key]) {
          b.hidden = true;
          return;
        }
        b.addEventListener('click', function () {
          if (current === s.key) return;
          applySection(s.key);
          syncTabs();
          setStatus(statusText());
          updateButtons();
        });
        tabsEl.appendChild(b);
      });

      // 提示行跟着区段变：写正文和写 CSS 该知道的注意事项不一样
      const note = document.createElement('div');
      note.className = 'page-editor-note';
      tabsEl.appendChild(note);

      host.parentNode.insertBefore(tabsEl, host);
      syncTabs();
    }

    function syncTabs() {
      if (!tabsEl) return;
      const btns = tabsEl.querySelectorAll('.page-editor-tab');
      for (let i = 0; i < btns.length; i++) {
        const key = btns[i].dataset.section;
        btns[i].classList.toggle('active', key === current);
        // 改过的区段打个点，切走再切回来也知道哪里动过
        btns[i].classList.toggle('dirty', sectionDirty(key));
      }
      const note = tabsEl.querySelector('.page-editor-note');
      if (note) {
        const sec = SECTIONS.filter(function (s) {
          return s.key === current;
        })[0];
        note.textContent = isTheme && current === 'style' ? THEME_STYLE_HINT : (sec && sec.hint) || '';
      }
    }

    async function open() {
      if (loading) return;
      loading = true;
      setStatus('正在加载…');

      try {
        // 板式读的是 CSS 本体，接口也不同：api/meta/theme-edit.js。
        // 它接受展示页路径，内部归一到 drafts/xxx.css。
        const url = isTheme
          ? '/api/meta/theme-edit?path=' + encodeURIComponent(draftPath)
          : '/api/draft/content?path=' + encodeURIComponent(draftPath);
        const r = await fetch(url, { credentials: 'same-origin' });
        const data = await r.json().catch(function () {
          return null;
        });

        if (!r.ok) {
          throw new Error((data && data.error) || 'HTTP ' + r.status);
        }
        if (!data || typeof data.content !== 'string') {
          throw new Error('草稿内容格式不对');
        }

        if (isTheme) {
          // 板式没有区段标记：整份 CSS 就是可编辑内容。
          boundary.editable = false;
          boundary.style = true;
          originals.style = normalize(data.content);
          buffers.style = originals.style;
          canEdit = data.canEdit !== false;
        } else {
          // 正文区段必须存在，否则这份草稿不是本编辑器产出的骨架。
          // 样式区段允许缺失（早期导入的草稿没有 STYLE 标记）：此时不显示
          // 那个标签，而不是让用户点进去保存时吃一个 400。
          if (!data.hasEditBoundary) {
            throw new Error('这份草稿里找不到 EDIT 标记，无法安全编辑正文');
          }

          boundary.editable = true;
          boundary.style = data.hasStyleBoundary === true;

          originals.editable = normalize(data.editable);
          originals.style = normalize(data.style);
          buffers.editable = originals.editable;
          buffers.style = originals.style;
        }

        const CM = await ensureCodeMirror();

        // 已经建过实例就复用，不重复 new
        if (cm) {
          applySection(current);
        } else {
          cm = CM(host, {
            value: buffers[current],
            mode: modeOf(current),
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
            buffers[current] = cm.getValue();
            setStatus(statusText());
            // 输入时就要更新标签上的脏点，不能等切标签才刷新——
            // 只改当前区段、不切走的话，用户看不到"有没有改动"的反馈。
            syncTabs();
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
          if (!canEdit) {
            cm.setOption('readOnly', true);
          }
        }

        renderTabs();
        // 只读时的状态行要说明"为什么存不了"，否则只看到灰掉的保存按钮。
        if (!canEdit) {
          setStatus('只有板式作者本人或站长可以修改这份样式', 'error');
        } else {
          setStatus(statusText());
        }

        // CodeMirror 在隐藏容器里创建时量不到尺寸，展开后必须刷一次。
        setTimeout(function () {
          if (cm) cm.refresh();
        }, 0);

        updateButtons();
      } catch (e) {
        setStatus('加载失败：' + (e.message || e), 'error');
        host.textContent = '加载失败：' + (e.message || e);
      } finally {
        loading = false;
      }
    }

    async function save() {
      if (!cm) return;
      if (!canEdit) {
        setStatus('只有板式作者本人或站长可以修改这份样式', 'error');
        return;
      }
      if (!isDirty()) {
        setStatus('没有需要保存的修改');
        return;
      }

      saveBtn.disabled = true;
      saveBtn.textContent = '保存中…';
      setStatus('正在保存…');

      try {
        // 只提交改过的区段。没动的区段不发，服务端就不会拿旧缓冲覆盖
        // 别处的改动（两个人先后保存不同区段时不会互相踩掉）。
        buffers[current] = cm.getValue();

        let apiUrl;
        let payload;
        let changed = [];

        if (isTheme) {
          // 板式整份 CSS 一次写完，没有区段可拼。
          apiUrl = '/api/meta/theme-edit';
          payload = { path: draftPath, content: buffers.style };
          changed = ['样式'];
        } else {
          apiUrl = '/api/draft/content';
          payload = { path: draftPath };
          SECTIONS.forEach(function (s) {
            if (!boundary[s.key]) return;
            if (!sectionDirty(s.key)) return;

            // 这一层只为让用户当场看到问题出在哪一段。真正的拦截在服务端：
            // 接口是公开可调的，前端校验挡不住直接 POST。
            if (STRUCTURE_ESCAPE_RE.test(buffers[s.key])) {
              throw new StructureEscapeError(s.label);
            }
            payload[s.key] = buffers[s.key];
            changed.push(s.label);
          });
        }

        if (!changed.length) {
          setStatus('没有需要保存的修改');
          return;
        }

        const r = await fetch(apiUrl, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          // 用规范化后的路径，与后端 isValidDraftPath 的约定一致
          body: JSON.stringify(payload),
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

        // 服务端已接受，把发出去的值记成新的基线，dirty 归零
        SECTIONS.forEach(function (s) {
          if (boundary[s.key]) originals[s.key] = buffers[s.key];
        });
        syncTabs();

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
        // 区段内容会把骨架撕开时，走单独的提示：这不是"保存失败"，
        // 而是内容本身要改，报错文案已经写清了怎么改。
        if (e && e.name === 'StructureEscapeError') {
          setStatus(e.message, 'error');
          await fw.ui.alert(e.message, { type: 'warn' });
          return;
        }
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
        const ok = await fw.ui.confirm('放弃全部修改，回到打开时的内容？', { type: 'warn' });
        if (!ok) return;
        // 「还原」对两个区段一起生效：只还原当前标签页会让人以为改动还在
        buffers.editable = originals.editable;
        buffers.style = originals.style;
        cm.setValue(buffers[current]);
        syncTabs();
        setStatus('已还原');
        updateButtons();
      });
    }

    if (closeBtn) {
      closeBtn.addEventListener('click', async function () {
        if (isDirty()) {
          const ok = await fw.ui.confirm('还有区段没保存，确定关闭吗？', { type: 'warn' });
          if (!ok) return;
        }
        block.hidden = true;
      });
    }
  }

  window.fw.pageActions.editor = { register: register };
})();
