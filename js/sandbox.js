// 沙盒站专属逻辑
// 依赖：core.js / layout.js / account.js / common.css

(function() {
  'use strict';
  const fw = window.fw || {};
  const esc = fw.esc;
  const statsEl        = document.getElementById('sbStats');
  const listEl         = document.getElementById('sbList');
  const toggleBtn      = document.getElementById('sbToggleForm');
  const formEl         = document.getElementById('sbForm');
  const cancelBtn      = document.getElementById('sbCancel');
  const submitBtn      = document.getElementById('sbSubmit');
  const resultEl       = document.getElementById('sbResult');
  const fileNameInput  = document.getElementById('sbFileName');
  const fileNameErr    = document.getElementById('sbFileNameError');
  const titleInput     = document.getElementById('sbTitle');
  const tagsInput      = document.getElementById('sbTags');
  const searchInput    = document.getElementById('sbSearch');
  const sbTypeRadios    = document.querySelectorAll('input[name="sbType"]');
  const sbPageFields    = document.getElementById('sbPageFields');
  const sbThemeFields   = document.getElementById('sbThemeFields');
  const themeImageInput = document.getElementById('sbThemeImage');
  const themeCategoryInput = document.getElementById('sbThemeCategory');
  const themeDescInput  = document.getElementById('sbThemeDesc');
  const themeTitleInput = document.getElementById('sbThemeTitle');
  const themeSubtitleInput = document.getElementById('sbThemeSubtitle');

  const STATUS_LABEL = {
    pending:  '待审',
    revision: '修改中',
    ready:    '可上线'
  };

  function api(path, opts) {
    opts = opts || {};
    opts.credentials = 'same-origin';
    return fetch(path, opts);
  }

  // 事件委托：提交审核按钮优先，整卡点击 → 新标签打开草稿
  if (listEl) {
    listEl.addEventListener('click', function(e) {
      const btn = e.target && e.target.closest && e.target.closest('.sb-publish-btn');
      if (btn) {
        e.stopPropagation();
        onPublishClick(btn);
        return;
      }

      const card = e.target && e.target.closest && e.target.closest('.sb-card');
      if (!card) return;
      const url = card.getAttribute('data-url');
      if (!url) return;
      window.open(url, '_blank', 'noopener,noreferrer');
    });
  }

  async function loadDrafts() {
    statsEl.textContent = '正在加载…';
    try {
      const r = await api('/api/drafts');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      if (!Array.isArray(data)) throw new Error('返回格式错误');
      window._sbAllDrafts = data;
      render(data);
    } catch (e) {
      statsEl.textContent = '⚠️ ' + e.message;
      listEl.innerHTML = '<div class="sb-empty">无法读取草稿列表</div>';
    }
  }

  async function onPublishClick(btn) {
    const path = btn.getAttribute('data-path');
    if (!path) return;
    if (!await fw.ui.confirm(
      '上线后草稿文件将移动到站点根目录，并出现在主站导航中。\n\n' +
      '注意：上线后无法通过沙盒站撤回，需要手动操作 GitHub。',
      { title: '提交审核', type: 'warn' }
    )) return;

    btn.disabled = true;
    btn.textContent = '提交中…';

    try {
      const r = await api('/api/submit-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: path })
      });
      const data = await r.json();

      if (r.ok) {
        await fw.ui.alert(
          '已提交：' + data.path + '\n\nCloudflare Pages 正在重新部署，约 1 分钟后访问主站即可看到。',
          { type: 'success' }
        );
        loadDrafts();
        return;
      }
      await fw.ui.alert('提交失败：' + (data.error || '未知错误'), { type: 'error' });
    } catch (e) {
      await fw.ui.alert('网络错误：' + e.message, { type: 'error' });
    }

    btn.disabled = false;
    btn.textContent = '提交审核';
  }

  function render(drafts) {
    const kw = (searchInput && searchInput.value || '').trim().toLowerCase();
    let filtered = drafts;
    if (kw) {
      filtered = drafts.filter(function(d) {
        const hay = [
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
      const sk = d.status || 'pending';
      const metaLines = [
        '<div class="sb-meta-line"><span class="sb-badge ' + esc(sk) + '">' +
          esc(STATUS_LABEL[sk] || sk) + '</span></div>'
      ];
      if (d.author) {
        const authorHtml = (typeof window.fw.displayNameById === 'function')
          ? window.fw.displayNameById(d.authorId, d.author)
          : window.fw.displayName(d.author, d.authorId);
        metaLines.push('<div class="sb-meta-line">by ' + authorHtml + '</div>');
      }
      if (d.date) {
        metaLines.push('<div class="sb-meta-line">' + esc(d.date) + '</div>');
      }

      const tagsHtml = (d.tags && d.tags.length)
        ? '<div class="sb-tags">' +
            d.tags.map(function(t) { return '<span>' + esc(t) + '</span>'; }).join('') +
          '</div>'
        : '';

      const draftUrl = '/' + String(d.path).replace(/^\//, '').replace(/\.html?$/i, '');

      const cu = fw.getCurrentUser && fw.getCurrentUser();
      const canPublish = cu && d.authorId === cu.id;

      let publishBtn = '';
      if (canPublish && d.status !== 'ready') {
        publishBtn = '<button type="button" class="sb-publish-btn" data-path="' + esc(d.path) + '">提交审核</button>';
      } else if (d.status === 'ready') {
        publishBtn = '<span class="sb-published-tag">已上线</span>';
      }

      return '<div class="sb-card" data-url="' + esc(draftUrl) + '">' +
        '<div class="sb-title">' + esc(fw.util.stripHtmlStrict(d.title)) + '</div>' +
        '<div class="sb-meta">' + metaLines.join('') + '</div>' +
        '<div class="sb-tags-wrap">' + tagsHtml + '</div>' +
        '<div class="sb-actions-wrap">' + publishBtn + '</div>' +
      '</div>';
    }).join('');
  }

  // 搜索框实时过滤（防抖 200ms）
  if (searchInput) {
    let searchTimer = null;
    searchInput.addEventListener('input', function() {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function() {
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
    toggleBtn.textContent = formEl.hidden ? '+ 新建页面' : '﹣ 收起';
    if (!formEl.hidden) fileNameInput.focus();
  });

  cancelBtn.addEventListener('click', function() {
    formEl.hidden = true;
    toggleBtn.textContent = '+ 新建页面';
    resultEl.hidden = true;
  });

  function currentType() {
    const checked = document.querySelector('input[name="sbType"]:checked');
    return checked ? checked.value : 'page';
  }

  // 拉取板式列表填充下拉（只拉一次）
  const themeSelect = document.getElementById('sbTheme');
  let themesLoaded = false;

  function loadThemes() {
    if (themesLoaded || !themeSelect) return;
    themesLoaded = true;

    fetch('/api/themes-list')
      .then(function(r) { return r.json(); })
      .then(function(data) {
        const themes = Array.isArray(data.themes) ? data.themes : [];
        themes.forEach(function(t) {
          // 跳过默认板式 —— 已经有"默认板式"选项
          if (t.id === 'faces-world') return;
          const opt = document.createElement('option');
          opt.value = t.id;
          opt.textContent = t.displayTitle || t.id;
          themeSelect.appendChild(opt);
        });
      })
      .catch(function() {
        // 拉取失败不阻断，只留默认选项
      });
  }

  loadThemes();

  // radio 切换：只控制表单字段显示
  sbTypeRadios.forEach(function(r) {
    r.addEventListener('change', function() {
      const isTheme = currentType() === 'theme';
      sbPageFields.hidden = isTheme;
      sbThemeFields.hidden = !isTheme;
      fileNameErr.hidden = true;
      fileNameInput.classList.remove('error');
    });
  });

  function showFileError(msg) {
    fileNameErr.textContent = msg;
    fileNameErr.hidden = false;
    fileNameInput.classList.add('error');
    fileNameInput.focus();
  }

  // 提交按钮
  submitBtn.addEventListener('click', function() {
    const type = currentType();
    let fname = fileNameInput.value.trim();
    let title = titleInput.value.trim();
    const tagsRaw = tagsInput.value.trim();

    fileNameErr.hidden = true;
    fileNameInput.classList.remove('error');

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

    if (type === 'theme') {
      if (!/^[a-z0-9-]+\.css$/.test(fname)) {
        showFileError('板式文件名格式：小写字母、数字、连字符 + .css');
        return;
      }
    } else {
      if (!/^[a-z0-9-]+\.html?$/.test(fname)) {
        showFileError('页面文件名格式：小写字母、数字、连字符 + .html');
        return;
      }
    }

    const themePayload = {};
    if (type === 'theme') {
      const img = themeImageInput.value.trim();
      const cat = themeCategoryInput.value.trim();
      const desc = themeDescInput.value.trim();
      const ttl = themeTitleInput.value.trim();
      const sub = themeSubtitleInput.value.trim();

      if (!img) { showFileError('请填写展示图片'); themeImageInput.focus(); return; }
      if (!/^[a-zA-Z0-9_\u4e00-\u9fa5\-\.]+\.(png|jpe?g|gif|webp|svg)$/i.test(img)) {
        showFileError('展示图片必须是一个图片文件名（png/jpg/gif/webp/svg）');
        themeImageInput.focus();
        return;
      }
      if (!cat) { showFileError('请填写板式分类'); themeCategoryInput.focus(); return; }
      if (!ttl) { showFileError('请填写板式主标题'); themeTitleInput.focus(); return; }

      themePayload.themeImage = img;
      themePayload.themeCategory = cat;
      themePayload.themeDesc = desc;
      themePayload.themeTitle = ttl;
      themePayload.themeSubtitle = sub;

      title = ttl;
    } else {
      if (!title) title = fname.replace(/\.html?$/i, '');
    }

    const tags = tagsRaw
      ? tagsRaw.split(/[,，]/).map(function(s) { return s.trim(); }).filter(Boolean)
      : [];

    submitBtn.disabled = true;
    submitBtn.textContent = '提交中…';
    resultEl.hidden = true;
    resultEl.className = 'sb-result';

    const payload = Object.assign({
      type: type,
      fileName: fname,
      title: title,
      tags: tags
    }, themePayload);

    // 页面模式：带板式选择
    if (type === 'page' && themeSelect) {
      payload.theme = themeSelect.value;
    }

    api('/api/drafts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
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
        resultEl.textContent = type === 'theme' ? '✅ 板式已创建。' : '✅ 草稿已创建。';
        fileNameInput.value = '';
        titleInput.value = '';
        tagsInput.value = '';
        if (themeSelect) themeSelect.value = '';
        themeImageInput.value = '';
        themeCategoryInput.value = '';
        themeDescInput.value = '';
        themeTitleInput.value = '';
        themeSubtitleInput.value = '';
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

  // 登录/登出后重载列表
  window.addEventListener('authchange', function() {
    loadDrafts();
  });

  loadDrafts();

})();