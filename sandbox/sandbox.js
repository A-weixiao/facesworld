/* ==============================================================
   sandbox.js — 沙盒站专属逻辑
   依赖：主站 common.js（已注入 header / sidebar / footer / modal / 账号系统）
        主站 common.css
   ============================================================== */

(function() {
  'use strict';
  var fw = window.fw || {};
  var esc = fw.esc;
  var statsEl        = document.getElementById('sbStats');
  var listEl         = document.getElementById('sbList');
  var toggleBtn      = document.getElementById('sbToggleForm');
  var formEl         = document.getElementById('sbForm');
  var cancelBtn      = document.getElementById('sbCancel');
  var submitBtn      = document.getElementById('sbSubmit');
  var resultEl       = document.getElementById('sbResult');
  var fileNameInput  = document.getElementById('sbFileName');
  var fileNameErr    = document.getElementById('sbFileNameError');
  var titleInput     = document.getElementById('sbTitle');
  var tagsInput      = document.getElementById('sbTags');
  var searchInput    = document.getElementById('sbSearch');

  var STATUS_LABEL = {
    pending:  '待审',
    revision: '修改中',
    ready:    '可上线'
  };

  // ============================================================
  // 编辑器状态
  // ============================================================
  var editorEl = null;
  var editorTextarea = null;
  var editorPath = null;
  var editorDirty = false;
  var editorTabSize = 2;

  // ============================================================
  // 工具函数
  // ============================================================

  function stripHtml(html) {
    var tmp = document.createElement('div');
    tmp.innerHTML = html || '';
    return (tmp.textContent || tmp.innerText || '').trim();
  }

  function api(path, opts) {
    opts = opts || {};
    opts.credentials = 'same-origin';
    return fetch(path, opts);
  }

  //  事件委托：发布按钮点击
  listEl.addEventListener('click', function(e) {
    var btn = e.target && e.target.closest && e.target.closest('.sb-publish-btn');
    if (!btn) return;
    onPublishClick(btn);
  });

  // ============================================================
  // 加载并渲染草稿列表
  // ============================================================
  //  非授权访问时，把整个页面替换成提示 —— 不露出沙盒骨架
  function blockPage(msg) {
    var container = document.querySelector('.page-container');
    if (!container) return;
    container.innerHTML =
      '<div style="text-align:center;padding:60px 20px;">' +
        '<div style="font-size:1.4rem;color:var(--text-primary);letter-spacing:4px;margin-bottom:16px;">' +
          '沙盒站暂未开放' +
        '</div>' +
        '<div style="color:var(--text-muted);font-size:0.95rem;line-height:1.8;">' +
          msg +
        '</div>' +
        '<div style="margin-top:24px;">' +
          '<a href="/index.html" class="acc-btn primary" style="text-decoration:none;">返回主页</a>' +
        '</div>' +
      '</div>';
  }

  function loadDrafts() {
    statsEl.textContent = '正在加载…';
    api('/api/drafts')
      .then(function(r) {
        if (r.status === 401) {
          blockPage('请先登录。');
          throw new Error('__blocked__');
        }
        if (r.status === 403) {
          blockPage('该功能尚未完成，目前仅对站长开放。');
          throw new Error('__blocked__');
        }
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function(data) {
        if (!Array.isArray(data)) throw new Error('返回格式错误');
        window._sbAllDrafts = data;
        render(data);
      })
      .catch(function(e) {
        if (e.message === '__blocked__') return;   // 已经整页替换，不再操作 DOM
        statsEl.textContent = '⚠️ ' + e.message;
        listEl.innerHTML = '<div class="sb-empty">无法读取草稿列表</div>';
      });
  }

  // ============================================================
  // 发布按钮点击处理
  // ============================================================
  async function onPublishClick(btn) {
    var path = btn.getAttribute('data-path');
    if (!path) return;
    if (!await fw.ui.confirm(
      '上线后草稿文件将移动到站点根目录，并出现在主站导航中。\n\n' +
      '注意：上线后无法通过沙盒站撤回，需要手动操作 GitHub。',
      { title: '发布上线', type: 'warn' }
    )) return;

    btn.disabled = true;
    btn.textContent = '发布中…';

    api('/api/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: path })
    })
    .then(function(r) {
      return r.json().then(function(data) { return { ok: r.ok, data: data }; });
    })
    .then(async function(res) {
      if (res.ok) {
        await fw.ui.alert(
          '已上线：' + res.data.path + '\n\nCloudflare Pages 正在重新部署，约 1 分钟后访问主站即可看到。',
          { type: 'success' }
        );
        loadDrafts();
      } else {
        await fw.ui.alert('发布失败：' + (res.data.error || '未知错误'), { type: 'error' });
        btn.disabled = false;
        btn.textContent = '发布上线';
      }
    })
    .catch(async function(err) {
      await fw.ui.alert('网络错误：' + err.message, { type: 'error' });
      btn.disabled = false;
      btn.textContent = '发布上线';
    });
  }

  // ============================================================
  // 加载并渲染草稿列表
  // ============================================================
  function render(drafts) {
    //  搜索过滤
    var kw = (searchInput && searchInput.value || '').trim().toLowerCase();
    var filtered = drafts;
    if (kw) {
      filtered = drafts.filter(function(d) {
        var hay = [
          d.title || '',
          d.path || '',
          d.author || '',
          (Array.isArray(d.tags) ? d.tags.join(' ') : '')
        ].join(' ').toLowerCase();
        return hay.indexOf(kw) !== -1;
      });
    }

    if (!filtered.length) {
      statsEl.textContent = kw
        ? '匹配 ' + filtered.length + ' / ' + drafts.length + ' 个草稿'
        : '共 0 个草稿';
      listEl.innerHTML = '<div class="sb-empty">' +
        (kw ? '没有匹配的草稿' : '暂无草稿') +
        '</div>';
      return;
    }

    filtered.sort(function(a, b) {
      return (b.date || '').localeCompare(a.date || '');
    });

    statsEl.textContent = kw
      ? '匹配 ' + filtered.length + ' / ' + drafts.length + ' 个草稿'
      : '共 ' + drafts.length + ' 个草稿';

    listEl.innerHTML = filtered.map(function(d) {
      var sk = d.status || 'pending';
      var metaLines = [
        '<div class="sb-meta-line"><span class="sb-badge ' + esc(sk) + '">' +
          esc(STATUS_LABEL[sk] || sk) + '</span></div>'
      ];
      if (d.author) {
        metaLines.push('<div class="sb-meta-line">by ' +
          window.fw.displayName(d.author, d.authorId) + '</div>');
      }
      if (d.date) {
        metaLines.push('<div class="sb-meta-line">' + esc(d.date) + '</div>');
      }

      var tagsHtml = (d.tags && d.tags.length)
        ? '<div class="sb-tags">' +
            d.tags.map(function(t) { return '<span>' + esc(t) + '</span>'; }).join('') +
          '</div>'
        : '';

      // 同源，草稿链接用绝对路径
      var draftUrl = '/' + String(d.path).replace(/^\//, '');

      var canPublish = fw.getCurrentUser &&
                       fw.getCurrentUser() &&
                       (d.authorId === fw.getCurrentUser().id ||
                        (d.authorId == null && d.author === fw.getCurrentUser().username));

      var publishBtn = '';
      if (canPublish && d.status !== 'ready') {
        publishBtn = '<button type="button" class="sb-publish-btn" data-path="' + esc(d.path) + '">发布上线</button>';
      } else if (d.status === 'ready') {
        publishBtn = '<span class="sb-published-tag">已上线</span>';
      }

      // 编辑权限：作者本人 或 站长
      var cu = fw.getCurrentUser && fw.getCurrentUser();
      var canEdit = cu && (
        (d.authorId != null && d.authorId === cu.id) ||
        (d.authorId == null && d.author === cu.username)
      );

      var editBtn = canEdit
        ? '<button type="button" class="sb-edit-btn" data-path="' + esc(d.path) + '">编辑</button>'
        : '';

      return '<div class="sb-card">' +
        '<div class="sb-title">' +
          '<a href="' + esc(draftUrl) + '" target="_blank" rel="noopener">' +
            esc(stripHtml(d.title)) +
          '</a>' +
        '</div>' +
        '<div class="sb-meta">' + metaLines.join('') + '</div>' +
        '<div class="sb-tags-wrap">' + tagsHtml + '</div>' +
        '<div class="sb-actions-wrap">' + editBtn + publishBtn + '</div>' +
      '</div>';
    }).join('');
  }

  // ============================================================
  // 表单展开 / 收起
  // ============================================================

  //  搜索框实时过滤（防抖 200ms）
  if (searchInput) {
    var searchTimer = null;
    searchInput.addEventListener('input', function() {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function() {
        // 从缓存重绘
        if (window._sbAllDrafts) render(window._sbAllDrafts);
      }, 200);
    });
  }

  toggleBtn.addEventListener('click', function() {
    if (!fw.getCurrentUser || !fw.getCurrentUser()) {
      if (window.fw.openAuth) window.fw.openAuth('login');
      return;
    }
    formEl.hidden = !formEl.hidden;
    toggleBtn.textContent = formEl.hidden ? '+ 新建页面' : '收起';
    if (!formEl.hidden) fileNameInput.focus();
  });

  cancelBtn.addEventListener('click', function() {
    formEl.hidden = true;
    toggleBtn.textContent = '+ 新建页面';
    resultEl.hidden = true;
  });

  fileNameInput.addEventListener('input', function() {
    fileNameInput.classList.remove('error');
    fileNameErr.hidden = true;
  });

  function showFileError(msg) {
    fileNameInput.classList.add('error');
    fileNameErr.textContent = msg;
    fileNameErr.hidden = false;
    fileNameInput.focus();
  }

  // ============================================================
  // 提交新草稿
  // ============================================================
  submitBtn.addEventListener('click', function() {
    if (!fw.getCurrentUser || !fw.getCurrentUser()) {
      if (window.fw.openAuth) window.fw.openAuth('login');
      return;
    }

    var fname   = fileNameInput.value.trim();
    var title   = titleInput.value.trim();
    var tagsRaw = tagsInput.value.trim();

    if (!fname) { showFileError('请填写文件名'); return; }

    fname = fname.replace(/^.*[\\/]/, '');

    if (/[\u4e00-\u9fa5]/.test(fname)) {
      showFileError('文件名不能包含中文');
      return;
    }
    if (/[A-Z]/.test(fname)) {
      showFileError('文件名不能包含大写字母，请改用小写');
      return;
    }
    if (!/^[a-z0-9-]+(\.[a-z0-9]+)?$/.test(fname)) {
      showFileError('只能使用小写字母、数字和连字符 -，后缀可选（如 .html）');
      return;
    }

    if (!title) title = fname.replace(/\.html?$/i, '');

    var tags = tagsRaw
      ? tagsRaw.split(/[,，]/).map(function(s) { return s.trim(); }).filter(Boolean)
      : [];

    submitBtn.disabled = true;
    submitBtn.textContent = '提交中…';
    resultEl.hidden = true;
    resultEl.className = 'sb-result';

    api('/api/drafts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: fname, title: title, tags: tags })
    })
    .then(function(r) {
      return r.json().then(function(data) {
        return { ok: r.ok, status: r.status, data: data };
      });
    })
    .then(function(res) {
      resultEl.hidden = false;
      if (res.ok) {
        resultEl.className = 'sb-result ok';
        resultEl.textContent = '✅ 草稿已创建。';
        fileNameInput.value = '';
        titleInput.value = '';
        tagsInput.value = '';
        loadDrafts();

        //  自动打开编辑器（用户刚创建完就想写内容）
        if (res.data && res.data.entry) {
          setTimeout(function () {
            openEditor(res.data.entry.path, res.data.entry.title);
          }, 300);
        }
      } else {
        resultEl.className = 'sb-result err';
        resultEl.textContent = '❌ ' + (res.data && res.data.error ? res.data.error : '提交失败（HTTP ' + res.status + '）');
      }
    })
    .catch(function(e) {
      resultEl.hidden = false;
      resultEl.className = 'sb-result err';
      resultEl.textContent = '❌ 网络错误：' + e.message;
    })
    .finally(function() {
      submitBtn.disabled = false;
      submitBtn.textContent = '创建草稿';
    });
  });

  // ============================================================
  // 监听登录状态变化
  // ============================================================
  window.addEventListener('authchange', function(e) {
    //  authchange 触发时先检查 authchange 里的 user
    //  如果没登录 → 整页替换；已登录 → 正常加载
    var user = e.detail && e.detail.user;
    if (user) {
      //  重新跑一遍 loadDrafts（服务端会再做一次 is_owner 校验）
      loadDrafts();
    } else {
      blockPage('请先登录。');
    }
  });

  // ============================================================
  // 草稿编辑器
  // ============================================================
  function buildEditor() {
    if (editorEl) return;

    editorEl = document.createElement('div');
    editorEl.className = 'draft-editor';
    editorEl.innerHTML =
      '<div class="draft-editor-header">' +
        '<div class="draft-editor-title" id="draftEditorTitle">编辑草稿</div>' +
        '<div class="draft-editor-actions">' +
          '<span class="draft-editor-status" id="draftEditorStatus"></span>' +
          '<button type="button" class="draft-editor-btn" id="draftEditorClose">关闭</button>' +
          '<button type="button" class="draft-editor-btn primary" id="draftEditorSave">保存</button>' +
        '</div>' +
      '</div>' +
      '<textarea class="draft-editor-textarea" id="draftEditorTextarea" spellcheck="false"></textarea>';

    document.body.appendChild(editorEl);

    editorTextarea = document.getElementById('draftEditorTextarea');

    // Tab 键插入缩进（用 tabSize）
    editorTextarea.addEventListener('keydown', function (e) {
      if (e.key === 'Tab') {
        e.preventDefault();
        var start = this.selectionStart;
        var end = this.selectionEnd;
        var tabSize = (fw.getCurrentUser && fw.getCurrentUser() && fw.getCurrentUser().tab_size) || 2;
        var indent = new Array(editorTabSize + 1).join(' ');

        if (start === end) {
          // 插入制表符
          this.value = this.value.slice(0, start) + indent + this.value.slice(end);
          this.selectionStart = this.selectionEnd = start + indent.length;
        } else {
          // 多行缩进
          var before = this.value.slice(0, start);
          var sel = this.value.slice(start, end);
          var after = this.value.slice(end);
          var lineStart = before.lastIndexOf('\n') + 1;
          var block = this.value.slice(lineStart, end);
          var indented = block.split('\n').map(function (l) { return indent + l; }).join('\n');
          this.value = this.value.slice(0, lineStart) + indented + after;
          this.selectionStart = lineStart;
          this.selectionEnd = lineStart + indented.length;
        }
        editorDirty = true;
      }
    });

    editorTextarea.addEventListener('input', function () {
      editorDirty = true;
      document.getElementById('draftEditorStatus').textContent = '未保存';
    });

    document.getElementById('draftEditorClose').addEventListener('click', async function () {
      if (editorDirty) {
        var ok = await fw.ui.confirm('有未保存的修改，确定关闭？', { type: 'warn' });
        if (!ok) return;
      }
      closeEditor();
    });

    document.getElementById('draftEditorSave').addEventListener('click', saveDraft);

    //  关闭标签页/刷新时的未保存警告
    //  现代浏览器只认 preventDefault()；returnValue 已弃用
    window.addEventListener('beforeunload', function (e) {
      if (editorDirty) {
        e.preventDefault();
      }
    });
  }

  function openEditor(draftPath, title) {
    buildEditor();

    //  读一次 tabSize
    var cu = fw.getCurrentUser && fw.getCurrentUser();
    editorTabSize = (cu && cu.tab_size) || 2;

    editorPath = draftPath;
    editorDirty = false;
    document.getElementById('draftEditorTitle').textContent =
      '编辑草稿 · ' + (title || draftPath);
    document.getElementById('draftEditorStatus').textContent = '加载中…';
    editorEl.classList.add('open');
    editorTextarea.value = '';

    fetch('/api/draft-content?path=' + encodeURIComponent(draftPath), {
      credentials: 'same-origin'
    })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
      .then(function (res) {
        if (res.ok && typeof res.data.content === 'string') {
          editorTextarea.value = res.data.content;
          document.getElementById('draftEditorStatus').textContent = '已加载';
          editorTextarea.focus();
        } else {
          document.getElementById('draftEditorStatus').textContent =
            '加载失败：' + ((res.data && res.data.error) || '未知错误');
        }
      })
      .catch(function (e) {
        document.getElementById('draftEditorStatus').textContent = '网络错误：' + e.message;
      });
  }

  function closeEditor() {
    if (!editorEl) return;
    editorEl.classList.remove('open');
    editorPath = null;
    editorDirty = false;

    // 清掉 URL 上的 ?edit=
    if (location.search.indexOf('edit=') !== -1) {
      history.replaceState(null, '', location.pathname);
    }
  }

  async function saveDraft() {
    if (!editorPath) return;
    var content = editorTextarea.value;
    var btn = document.getElementById('draftEditorSave');
    btn.disabled = true;
    btn.textContent = '保存中…';
    document.getElementById('draftEditorStatus').textContent = '';

    try {
      var r = await fetch('/api/draft-content', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: editorPath, content: content })
      });
      var data = await r.json();
      if (r.ok && data.success) {
        editorDirty = false;
        document.getElementById('draftEditorStatus').textContent = '已保存';
        // 刷新列表（标题可能变了）
        loadDrafts();
      } else {
        await fw.ui.alert('保存失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
      }
    } catch (e) {
      await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
    } finally {
      btn.disabled = false;
      btn.textContent = '保存';
    }
  }

  // 事件委托：点"编辑"按钮
  listEl.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest && e.target.closest('.sb-edit-btn');
    if (!btn) return;
    var path = btn.getAttribute('data-path');
    if (!path) return;
    var draft = (window._sbAllDrafts || []).find(function (d) { return d.path === path; });
    openEditor(path, draft ? draft.title : null);
  });

  // 创建草稿成功后打开编辑器
  // 找到 submitBtn 的 .then 里 resultEl.textContent = '✅ 草稿已提交...' 那段
  // 在 loadDrafts() 前加 openEditor(res.data.entry.path, res.data.entry.title)

  // URL 参数：?edit=drafts/xxx.html 自动打开编辑器
  (function checkAutoOpen() {
    try {
      var sp = new URLSearchParams(location.search);
      var editPath = sp.get('edit');
      if (editPath && /^drafts\/[a-z0-9-]+\.html?$/i.test(editPath)) {
        // 等草稿列表加载完再打开（拿到 title）
        setTimeout(function () {
          var draft = (window._sbAllDrafts || []).find(function (d) { return d.path === editPath; });
          openEditor(editPath, draft ? draft.title : null);
        }, 600);
      }
    } catch (e) {}
  })();

  // 初始加载
  loadDrafts();

})();