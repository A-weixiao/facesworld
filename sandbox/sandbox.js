/* ==============================================================
   sandbox.js — 沙盒站专属逻辑
   依赖：/js/core.js、/js/layout.js、/js/account.js（已注入 header / sidebar / footer / modal / 账号系统）
        /common.css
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

  // ============================================================
  // 提交审核按钮 —— 事件委托
  // ============================================================
  if (listEl) {
    listEl.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest && e.target.closest('.sb-publish-btn');
      if (!btn) return;
      onPublishClick(btn);
    });
  }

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
      { title: '提交审核', type: 'warn' }
    )) return;

    btn.disabled = true;
    btn.textContent = '提交中…';

    api('/api/submit-review', {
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
          '已提交：' + res.data.path + '\n\nCloudflare Pages 正在重新部署，约 1 分钟后访问主站即可看到。',
          { type: 'success' }
        );
        loadDrafts();
      } else {
        await fw.ui.alert('提交失败：' + (res.data.error || '未知错误'), { type: 'error' });
        btn.disabled = false;
        btn.textContent = '提交审核';
      }
    })
    .catch(async function(err) {
      await fw.ui.alert('网络错误：' + err.message, { type: 'error' });
      btn.disabled = false;
      btn.textContent = '提交审核';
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
        publishBtn = '<button type="button" class="sb-publish-btn" data-path="' + esc(d.path) + '">提交审核</button>';
      } else if (d.status === 'ready') {
        publishBtn = '<span class="sb-published-tag">已上线</span>';
      }

      return '<div class="sb-card">' +
        '<div class="sb-title">' +
          '<a href="' + esc(draftUrl) + '" target="_blank" rel="noopener">' +
            esc(stripHtml(d.title)) +
          '</a>' +
        '</div>' +
        '<div class="sb-meta">' + metaLines.join('') + '</div>' +
        '<div class="sb-tags-wrap">' + tagsHtml + '</div>' +
        '<div class="sb-actions-wrap">' + publishBtn + '</div>' +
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

  // 初始加载
  loadDrafts();

})();