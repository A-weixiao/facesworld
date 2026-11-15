// 沙盒站主页的新建表单交互
// 依赖：fw.ui / /api/themes-list / /api/drafts
// 加载页面：沙盒站主页
//
// 职责：
//   页面与板式两种类型的表单切换
//   板式下拉的选项加载
//   表单提交与结果提示
//
// 草稿列表逻辑在 js/sandbox.js 中。

(function () {
  'use strict';

  const fw = window.fw;
  if (!fw) return;

  // 页面无新建表单时跳过
  const formEl = document.getElementById('sbForm');
  if (!formEl) return;

  const submitBtn = document.getElementById('sbSubmit');
  const cancelBtn = document.getElementById('sbCancel');
  const resultEl = document.getElementById('sbResult');
  const fileNameInput = document.getElementById('sbFileName');
  const fileNameErr = document.getElementById('sbFileNameError');
  const titleInput = document.getElementById('sbTitle');
  const tagsInput = document.getElementById('sbTags');
  const sbTypeRadios = document.querySelectorAll('input[name="sbType"]');
  const sbPageFields = document.getElementById('sbPageFields');
  const sbThemeFields = document.getElementById('sbThemeFields');
  const themeImageInput = document.getElementById('sbThemeImage');
  const themeCategoryInput = document.getElementById('sbThemeCategory');
  const themeDescInput = document.getElementById('sbThemeDesc');
  const themeTitleInput = document.getElementById('sbThemeTitle');
  const themeSubtitleInput = document.getElementById('sbThemeSubtitle');
  const themeSelect = document.getElementById('sbTheme');

  // 目标站下拉仅站长可见。非站长提交时不传 target 字段，
  // 服务端默认为 main。
  const targetSelect = document.getElementById('sbTarget');

  function initTargetSelect() {
    if (!targetSelect) return;
    const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
    if (cu && cu.is_owner) {
      // 显示外层容器
      const wrap = targetSelect.closest('.sb-form-row');
      if (wrap) wrap.hidden = false;

      // 强制隐藏原生 select，绝对不让它露出来
      targetSelect.style.display = 'none';

      // 确保自定义 UI 被初始化
      if (window.fwSelect && window.fwSelect.initOne) {
        window.fwSelect.initOne(targetSelect);
      }
    }
  }
  if (fw.rolesReady) {
    fw.rolesReady.then(initTargetSelect);
  }
  window.addEventListener('authchange', initTargetSelect);

  function api(path, opts) {
    opts = opts || {};
    opts.credentials = 'same-origin';
    return fetch(path, opts);
  }

  function currentType() {
    const checked = document.querySelector('input[name="sbType"]:checked');
    return checked ? checked.value : 'page';
  }

  // ============================================================
  // 板式下拉加载
  // ============================================================
  //
  // 仅加载一次。默认板式已由 HTML 静态提供，此处跳过 faces-world。
  let themesLoaded = false;
  function loadThemes() {
    if (themesLoaded || !themeSelect) return;
    themesLoaded = true;
    fetch('/api/themes-list')
      .then(function (r) {
        return r.json();
      })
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

  // 类型切换时显示对应字段组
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

  // ============================================================
  // 表单提交
  // ============================================================
  //
  // 文件名规则：
  //   页面  小写字母、数字、连字符 + .html
  //   板式  小写字母、数字、连字符 + .css
  //
  // 板式字段：展示图片为已上传的图片文件名（不含 /local--files/ 前缀）。
  // 主标题必填，分类必填，描述与副标题可选。
  //
  // 提交成功后清空表单，保留结果提示。失败时显示错误文本。

  submitBtn.addEventListener('click', function () {
    const type = currentType();
    let fname = fileNameInput.value.trim();
    let title = titleInput.value.trim();
    const tagsRaw = tagsInput.value.trim();

    fileNameErr.hidden = true;
    fileNameInput.classList.remove('error');

    if (!fname) {
      showFileError('请填写文件名');
      return;
    }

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
    // 拦截下划线（系统保留字符）
    if (/_/.test(fname)) {
      showFileError('文件名不能包含下划线 _（系统保留字符）');
      return;
    }

    if (type === 'theme') {
      if (!/^[a-z0-9-]+\.css$/.test(fname)) {
        showFileError('板式文件名格式：小写字母、数字、连字符 + .css');
        return;
      }
    } else {
      // 页面支持 .md 和 .html 两种后缀
      if (!/^[a-z0-9-]+\.(md|html?)$/i.test(fname)) {
        showFileError('页面文件名格式：小写字母、数字、连字符 + .md 或 .html');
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

      if (!img) {
        showFileError('请填写展示图片');
        themeImageInput.focus();
        return;
      }
      if (!/^[a-zA-Z0-9_\u4e00-\u9fa5\-\.]+\.(png|jpe?g|gif|webp|svg)$/i.test(img)) {
        showFileError('展示图片必须是一个图片文件名（png/jpg/gif/webp/svg）');
        themeImageInput.focus();
        return;
      }
      if (!cat) {
        showFileError('请填写板式分类');
        themeCategoryInput.focus();
        return;
      }
      if (!ttl) {
        showFileError('请填写板式主标题');
        themeTitleInput.focus();
        return;
      }

      themePayload.themeImage = img;
      themePayload.themeCategory = cat;
      themePayload.themeDesc = desc;
      themePayload.themeTitle = ttl;
      themePayload.themeSubtitle = sub;

      title = ttl;
    } else {
      // 标题留空时以文件名（去掉扩展名）作为默认标题
      if (!title) title = fname.replace(/\.html?$/i, '');
    }

    const tags = tagsRaw
      ? tagsRaw
          .split(/[,，]/)
          .map(function (s) {
            return s.trim();
          })
          .filter(Boolean)
      : [];

    submitBtn.disabled = true;
    submitBtn.textContent = '提交中…';
    resultEl.hidden = true;
    resultEl.className = 'sb-result';

    const payload = Object.assign(
      {
        type: type,
        fileName: fname,
        title: title,
        tags: tags,
      },
      themePayload,
    );

    if (type === 'page' && themeSelect) {
      payload.theme = themeSelect.value;
    }

    // 直接提交目标站。如果普通用户看不到这个控件，targetSelect 的值可能是空或 main。
    // 服务端会严格校验 is_owner 权限。
    if (type === 'page' && targetSelect) {
      payload.target = targetSelect.value || 'main';
    }

    api('/api/drafts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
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
          resultEl.textContent =
            type === 'theme'
              ? '✅ 板式已创建，可在草稿列表里查看。'
              : '✅ 草稿已创建，可在草稿列表里查看。';
          clearForm();
          resultEl.hidden = false;
        } else {
          resultEl.className = 'sb-result e';
          resultEl.textContent =
            '❌ ' + ((res.data && res.data.error) || '提交失败（HTTP ' + res.status + '）');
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
