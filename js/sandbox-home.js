// 沙盒站主页的新建表单交互
// 依赖：fw.ui / /api/meta/themes / /api/draft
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
    fetch('/api/meta/themes')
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

  // ============================================================
  // 迭代页（-partN）的标签锁定
  // ============================================================
  //
  // 迭代页与主页面共用标签，所以新建 xxx-part2 时不该让人手填标签——
  // 填了也只会造成主页面与 part 页不一致。这里在文件名输入后检测：
  //   1. 是 -partN 格式 → 锁定标签栏
  //   2. 若主页面存在 → 把它的标签自动填入（只读展示）
  //   3. 主页面不存在 → 锁定并提示「先创建主页面」
  //
  // 判断依据与服务端的 canonicalPagePath / iterationBase 一致：
  // 形如 base-partN.html，N 为数字。
  //
  // ⚠️ 规则（2026-12-12 定）：
  //   文件名是 -partN 时，标签栏**禁用并置灰**，表示不可更改。
  //   · 不请求主页面、不自动填入主页面的标签
  //   · 不清空用户已经输入的内容
  //   · 不拦截提交
  //   · 提交时**静默丢弃**标签（见 submit 里的处理）
  //   主页面存不存在都不影响这里 —— 判定只看文件名本身。

  let partLocked = false;

  function detectPart(fname) {
    const m = String(fname || '')
      .trim()
      .replace(/^.*[\\/]/, '')
      .match(/^(.*?)-part(\d+)(?:\.(?:html?))?$/i);
    if (!m) return null;
    return { base: m[1], num: parseInt(m[2], 10) };
  }

  function setTagsLocked(locked) {
    partLocked = locked;
    if (!tagsInput) return;

    tagsInput.readOnly = locked;
    tagsInput.classList.toggle('sb-locked', locked);

    // 提示文字
    let hint = document.getElementById('sbTagsHint');
    if (!hint) {
      hint = document.createElement('div');
      hint.id = 'sbTagsHint';
      hint.className = 'sb-field-hint';
      tagsInput.parentNode.appendChild(hint);
    }

    if (locked) {
      // 刻意不动 tagsInput.value：用户已经填的内容原样留着，
      // 只是框变深表示"不会生效"。
      hint.textContent = '迭代页与主页面共用标签，此处不可更改';
      hint.hidden = false;
    } else {
      hint.hidden = true;
      hint.textContent = '';
    }
  }

  // 文件名变化时检测。纯本地判断，不发请求。
  function checkPart() {
    if (!fileNameInput) return;
    const info = detectPart(fileNameInput.value);
    const shouldLock = !!info;
    if (shouldLock !== partLocked) setTagsLocked(shouldLock);
  }

  if (fileNameInput) {
    // 纯本地判断，不需要防抖，也不需要 blur 再查一次
    fileNameInput.addEventListener('input', checkPart);
    fileNameInput.addEventListener('blur', checkPart);
  }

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
      showFileError('文件名不能包含大写字母');
      return;
    }
    if (/_/.test(fname)) {
      showFileError('文件名不能包含下划线 _');
      return;
    }

    // 后缀由系统自动加，用户只能填名字。
    //
    // 之前允许用户写 .html / .css，还兼容 .md、.htm，后端再各自归一化 ——
    // 规则分散在前后端三处，容易出现"建得出来但用不了"的草稿。
    // 现在只有一条：不许带点。
    if (fname.indexOf('.') !== -1) {
      showFileError(
        type === 'theme'
          ? '文件名不能包含点和后缀'
          : '文件名不能包含点和后缀',
      );
      return;
    }

    if (type === 'theme') {
      if (!/^[a-z0-9-]+$/.test(fname)) {
        showFileError('文件名只能包含小写字母、数字、连字符');
        return;
      }
    } else {
      if (!/^[a-z0-9-]+$/.test(fname)) {
        showFileError('文件名只能包含小写字母、数字、连字符');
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
      if (!sub) {
        showFileError('请填写板式副标题');
        themeSubtitleInput.focus();
        return;
      }

      themePayload.themeImage = img;
      themePayload.themeCategory = cat;
      themePayload.themeDesc = desc;
      themePayload.themeTitle = ttl;
      themePayload.themeSubtitle = sub;

      title = ttl;
    } else {
      // 标题必填。留空会退化成用文件名当标题，列表里全是英文 slug。
      if (!title) {
        showFileError('请填写标题');
        titleInput.focus();
        return;
      }
    }

    const tags = tagsRaw
      ? tagsRaw
          .split(/[,，]/)
          .map(function (s) {
            return s.trim();
          })
          .filter(Boolean)
      : [];

    // 迭代页（xxx-partN）：标签一律禁用并丢弃。
    //
    // 产品规则：part 页与主页面共用同一套标签，所以文件名一旦是 -partN，
    // 标签栏就变成只读并置灰。这里**不拦截提交**，也不清空用户已填的内容 ——
    // 只是提交时静默丢弃，最终落库的是空数组（标签共享由后续的整组同步保证）。
    //
    // 之前是"从主页面拉标签自动填入 + 主页面不存在就拦下"，现在改为
    // 纯前端置灰 + 静默丢弃，后端也不再因为主页面不存在而报错。
    if (type !== 'theme' && detectPart(fname)) {
      tags.length = 0;
    }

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

    api('/api/draft', {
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
