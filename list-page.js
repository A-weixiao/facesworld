// 总览页面的编号列表 + 名称编辑
//
// 单组用法：
//   window.fw.initListPage({
//     prefix, listKey, itemLabel, listContainerId,
//     toggleId, modalId, pathId, nameId, errId, cancelId, submitId,
//     modalTitle, placeholders: { path, name }
//   })
//
// 多组用法：cfg.groups = [{ prefix, listContainerId, labelPrefix, faceClass, faceParts, linkClass }, ...]
//   多组时不使用 cfg.prefix / cfg.listContainerId

(function() {
  'use strict';

  const NAMES_URL = '/list-names.json';
  const MAX_NUM = 99;

  window.fw.initListPage = function(cfg) {
    if (!cfg || !cfg.listKey) return;

    // 归一化：单组 / 多组
    let groups = cfg.groups;
    if (!Array.isArray(groups) || !groups.length) {
      if (!cfg.prefix || !cfg.listContainerId) return;
      groups = [{
        prefix: cfg.prefix,
        listContainerId: cfg.listContainerId,
        labelPrefix: '',
        faceClass: null,
        faceParts: null,
        linkClass: null
      }];
    }

    const listKey   = cfg.listKey;
    const itemLabel = cfg.itemLabel || '条目';
    const toggleId  = cfg.toggleId;
    const modalId   = cfg.modalId;
    const pathId    = cfg.pathId;
    const nameId    = cfg.nameId;
    const errId     = cfg.errId;
    const cancelId  = cfg.cancelId;
    const submitId  = cfg.submitId;
    const modalTitle = cfg.modalTitle || ('添加' + itemLabel + '名称');
    const placeholders = cfg.placeholders || {};

    // 1. 生成列表
    function renderGroup(g) {
      const ul = document.getElementById(g.listContainerId);
      if (!ul) return;

      ul.setAttribute('data-list-key', listKey);
      const labelPrefix = g.labelPrefix || '';
      let faceHtml = '';
      if (g.faceClass) {
        faceHtml = '<span class="' + g.faceClass + '">';
        (g.faceParts || []).forEach(function(p) {
          faceHtml += '<span class="' + p[0] + '">' + p[1] + '</span>';
        });
        faceHtml += '</span>';
      }

      const buf = [];
      for (let i = 1; i <= MAX_NUM; i++) {
        const path = '/' + g.prefix + '-' + i + '.html';
        let label;
        if (g.faceClass) {
          label = labelPrefix + faceHtml + ' -' + i + ' - ';
        } else {
          label = g.prefix + '-' + i + ' - ';
        }
        const aClass = g.linkClass ? ' class="' + g.linkClass + '"' : '';
        buf.push(
          '<li><a href="' + path + '"' + aClass + '>' +
            label +
            '<span class="list-item-name" data-path="' + path + '">[No Data]</span>' +
          '</a></li>'
        );
      }
      ul.innerHTML = buf.join('');
    }
    groups.forEach(renderGroup);

    // 2. 动态插入弹窗 HTML
    (function ensureModal() {
      if (!modalId || document.getElementById(modalId)) return;
      const html =
        '<div class="auth-modal" id="' + modalId + '" hidden>' +
          '<div class="auth-box">' +
            '<h3>' + modalTitle + '</h3>' +
            '<div class="auth-row">' +
              '<input type="text" id="' + pathId + '" placeholder="' +
              (placeholders.path || ('文件名（不含 .html）')) +
              '" autocomplete="off" spellcheck="false">' +
            '</div>' +
            '<div class="auth-row">' +
              '<input type="text" id="' + nameId + '" placeholder="' +
              (placeholders.name || '名称') +
              '" autocomplete="off">' +
            '</div>' +
            '<div class="auth-error" id="' + errId + '"></div>' +
            '<div class="auth-actions">' +
              '<button type="button" class="acc-btn" id="' + cancelId + '">取消</button>' +
              '<button type="button" class="acc-btn primary" id="' + submitId + '">保存</button>' +
            '</div>' +
          '</div>' +
        '</div>';
      document.body.insertAdjacentHTML('beforeend', html);
    })();

    // 3. 名字缓存 / 渲染
    const NAMES = {};

    function normalizePath(p) {
      p = String(p || '').replace(/^\//, '').replace(/\.html?$/i, '');
      return '/' + p + '.html';
    }
    function applyNames() {
      const scope = '[data-list-key="' + listKey + '"] .list-item-name[data-path]';
      document.querySelectorAll(scope).forEach(function(el) {
        const path = normalizePath(el.getAttribute('data-path'));
        const name = NAMES[path];
        el.textContent = (name && String(name).length) ? name : '[No Data]';
      });
    }
    function loadNames() {
      // 加时间戳绕过缓存
      fetch(NAMES_URL + '?t=' + Date.now())
        .then(function(r) { return r.ok ? r.json() : []; })
        .then(function(arr) {
          if (!Array.isArray(arr)) return;
          arr.forEach(function(item) {
            if (item && item.list === listKey && item.path) {
              NAMES[normalizePath(item.path)] = item.name || '';
            }
          });
          applyNames();
        })
        .catch(function() {});
    }

    // 4. 弹窗逻辑
    (function bindModal() {
      const modalEl   = document.getElementById(modalId);
      const pathInput = document.getElementById(pathId);
      const nameInput = document.getElementById(nameId);
      const errEl     = document.getElementById(errId);
      const cancelBtn = document.getElementById(cancelId);
      const submitBtn = document.getElementById(submitId);

      if (!modalEl) return;

      function openModal() {
        pathInput.value = '';
        nameInput.value = '';
        errEl.textContent = '';
        pathInput.classList.remove('error');
        nameInput.classList.remove('error');
        modalEl.hidden = false;
        pathInput.focus();
      }
      function closeModal() { modalEl.hidden = true; }
      function showError(msg, which) {
        errEl.textContent = msg;
        if (which === 'path') pathInput.classList.add('error');
        if (which === 'name') nameInput.classList.add('error');
      }

      document.addEventListener('click', function(e) {
        if (!toggleId) return;
        const btn = e.target && e.target.closest && e.target.closest('#' + toggleId);
        if (!btn) return;
        e.preventDefault();
        const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) { if (window.fw.openAuth) window.fw.openAuth('login'); return; }
        openModal();
      });

      cancelBtn.addEventListener('click', closeModal);
      modalEl.addEventListener('click', function(e) {
        if (e.target === modalEl) closeModal();
      });
      document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape' && !modalEl.hidden) closeModal();
      });

      pathInput.addEventListener('input', function() {
        pathInput.classList.remove('error');
        errEl.textContent = '';
      });
      nameInput.addEventListener('input', function() {
        nameInput.classList.remove('error');
        errEl.textContent = '';
      });

      submitBtn.addEventListener('click', function() {
        const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) { if (window.fw.openAuth) window.fw.openAuth('login'); return; }

        const rawPath = pathInput.value.trim().replace(/\.html?$/i, '');
        const name    = nameInput.value.trim();

        if (!rawPath) { showError('请填写文件名', 'path'); pathInput.focus(); return; }
        if (!/^[a-zA-Z0-9_\-\.]+$/.test(rawPath)) {
          showError('文件名只能包含字母、数字、下划线、连字符和点', 'path');
          pathInput.focus(); return;
        }
        if (name.length > 100) {
          showError('名称不能超过 100 个字符', 'name');
          nameInput.focus(); return;
        }

        const fullPath = '/' + rawPath + '.html';

        submitBtn.disabled = true;
        submitBtn.textContent = '保存中…';
        errEl.textContent = '';

        fetch('/api/set-list-name', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ list: listKey, path: fullPath, name: name })
        })
        .then(function(r) {
          return r.json().then(function(d) { return { ok: r.ok, data: d }; });
        })
        .then(function(res) {
          if (res.ok && res.data.success) {
            const np = normalizePath(fullPath);
            if (name) { NAMES[np] = name; } else { delete NAMES[np]; }
            applyNames();
            closeModal();
          } else {
            showError((res.data && res.data.error) || '保存失败');
          }
        })
        .catch(function(e) { showError('网络错误：' + e.message); })
        .finally(function() {
          submitBtn.disabled = false;
          submitBtn.textContent = '保存';
        });
      });
    })();

    loadNames();
  };
})();