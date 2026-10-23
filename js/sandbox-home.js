// 沙盒站主页：新建表单交互
// 只处理"新建页面/板式"，不处理列表
// 依赖：core.js / layout.js / account.js

(function () {
  'use strict';

  const fw = window.fw;
  if (!fw) return;

  // 表单元素（如果主页没加载表单，直接跳过）
  const formEl = document.getElementById('sbForm');
  if (!formEl) return;

  const submitBtn      = document.getElementById('sbSubmit');
  const cancelBtn      = document.getElementById('sbCancel');
  const resultEl       = document.getElementById('sbResult');
  const fileNameInput  = document.getElementById('sbFileName');
  const fileNameErr    = document.getElementById('sbFileNameError');
  const titleInput     = document.getElementById('sbTitle');
  const tagsInput      = document.getElementById('sbTags');
  const sbTypeRadios   = document.querySelectorAll('input[name="sbType"]');
  const sbPageFields   = document.getElementById('sbPageFields');
  const sbThemeFields  = document.getElementById('sbThemeFields');
  const themeImageInput    = document.getElementById('sbThemeImage');
  const themeCategoryInput = document.getElementById('sbThemeCategory');
  const themeDescInput     = document.getElementById('sbThemeDesc');
  const themeTitleInput    = document.getElementById('sbThemeTitle');
  const themeSubtitleInput = document.getElementById('sbThemeSubtitle');
  const themeSelect        = document.getElementById('sbTheme');
  const targetSelect       = document.getElementById('sbTarget');

  function api(path, opts) {
    opts = opts || {};
    opts.credentials = 'same-origin';
    return fetch(path, opts);
  }

  function currentType() {
    const checked = document.querySelector('input[name="sbType"]:checked');
    return checked ? checked.value : 'page';
  }

  // 拉板式列表填充下拉
  let themesLoaded = false;
  function loadThemes() {
    if (themesLoaded || !themeSelect) return;
    themesLoaded = true;
    fetch('/api/themes-list')
      .then(function (r) { return r.json(); })
      .then(function (data) {
        const themes = Array.isArray(data.themes) ? data.themes : [];
        themes.forEach(function (t) {
          if (t.id === 'faces-world') return;
          const opt = document.createElement('option');
          opt.value = t.id;
          opt.textContent = t.displayTitle || t.id;
          themeSelect.appendChild(opt);
        });
      })
      .catch(function () {});
  }
  loadThemes();

  // 目标站下拉仅站长可见。非站长保持 hidden。
  function initTargetSelect() {
    if (!targetSelect) return;
    const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
    if (cu && cu.is_owner) {
      targetSelect.hidden = false;
      const wrap = targetSelect.closest('.sb-form-row');
      if (wrap) wrap.hidden = false;
    }
  }
  if (window.fw.rolesReady) {
    window.fw.rolesReady.then(initTargetSelect);
  }
  window.addEventListener('authchange', initTargetSelect);

  // 类型切换
  sbTypeRadios.forEach(function (r) {
    r.addEventListener('change', function () {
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

  function clearForm() {
    fileNameInput.value = '';
    titleInput.value = '';
    tagsInput.value = '';
    if (themeSelect) themeSelect.value = '';
    themeImageInput.value = '';
    themeCategoryInput.value = '';
    themeDescInput.value = '';
    themeTitleInput.value = '';
    themeSubtitleInput.value = '';
    fileNameErr.hidden = true;
    fileNameInput.classList.remove('error');
    resultEl.hidden = true;
  }

  cancelBtn.addEventListener('click', clearForm);

  submitBtn.addEventListener('click', function () {
    const type = currentType();
    let fname = fileNameInput.value.trim();
    let title = titleInput.value.trim();
    const tagsRaw = tagsInput.value.trim();

    fileNameErr.hidden = true;
    fileNameInput.classList.remove('error');

    if (!fname) { showFileError('请填写文件名'); return; }

    // 去掉可能的路径前缀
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
      ? tagsRaw.split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean)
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

    if (type === 'page' && targetSelect && !targetSelect.hidden) {
      payload.target = targetSelect.value || 'main';
    }

    if (type === 'page' && themeSelect) {
      payload.theme = themeSelect.value;
    }

    api('/api/drafts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    .then(function (r) {
      return r.json().then(function (data) {
        return { ok: r.ok, status: r.status, data: data };
      });
    })
    .then(function (res) {
      resultEl.hidden = false;
      if (res.ok) {
        resultEl.className = 'sb-result ok';
        resultEl.textContent = type === 'theme'
          ? '✅ 板式已创建，可在草稿列表里查看。'
          : '✅ 草稿已创建，可在草稿列表里查看。';
        clearForm();
        resultEl.hidden = false;
        // 页面数据可能变化，让用户自己刷新时再看统计
      } else {
        resultEl.className = 'sb-result e';
        resultEl.textContent = '❌ ' + ((res.data && res.data.error) || '提交失败（HTTP ' + res.status + '）');
      }
    })
    .catch(function (e) {
      resultEl.hidden = false;
      resultEl.className = 'sb-result e';
      resultEl.textContent = '❌ 网络错误：' + e.message;
    })
    .finally(function () {
      submitBtn.disabled = false;
      submitBtn.textContent = '创建';
    });
  });
})();