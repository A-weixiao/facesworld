/* ==============================================================
   list-page.js — 总览页面的编号列表 + 名称编辑

   单组用法：
     window.fw.initListPage({
       prefix: 'entity',
       listKey: 'entities',
       itemLabel: '生物',
       listContainerId: 'entity-list',
       toggleId: 'enedToggle',
       modalId:  'enedModal',
       pathId:   'enedPath',
       nameId:   'enedName',
       errId:    'enedError',
       cancelId: 'enedCancel',
       submitId: 'enedSubmit',
       modalTitle: '添加生物名称',
       placeholders: { path: '...', name: '...' }
     });

   多组用法：
     window.fw.initListPage({
       listKey: 'regions',
       itemLabel: '区域',
       groups: [
         { prefix, listContainerId, labelPrefix, faceClass, faceParts, linkClass },
         ...
       ],
       toggleId, modalId, pathId, nameId, errId, cancelId, submitId,
       modalTitle, placeholders
     });
   ============================================================== */
(function() {
  'use strict';

  var NAMES_URL = '/list-names.json';
  var MAX_NUM = 99;

  window.fw.initListPage = function(cfg) {
    if (!cfg || !cfg.listKey) return;

    // ---- 归一化：单组 / 多组 ----
    var groups = cfg.groups;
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

    var listKey   = cfg.listKey;
    var itemLabel = cfg.itemLabel || '条目';
    var toggleId  = cfg.toggleId;
    var modalId   = cfg.modalId;
    var pathId    = cfg.pathId;
    var nameId    = cfg.nameId;
    var errId     = cfg.errId;
    var cancelId  = cfg.cancelId;
    var submitId  = cfg.submitId;
    var modalTitle = cfg.modalTitle || ('添加' + itemLabel + '名称');
    var placeholders = cfg.placeholders || {};

    // ---------- 1. 生成列表 ----------
    function renderGroup(g) {
      var ul = document.getElementById(g.listContainerId);
      if (!ul) return;

      ul.setAttribute('data-list-key', listKey);
      var labelPrefix = g.labelPrefix || '';
      var faceHtml = '';
      if (g.faceClass) {
        faceHtml = '<span class="' + g.faceClass + '">';
        (g.faceParts || []).forEach(function(p) {
          faceHtml += '<span class="' + p[0] + '">' + p[1] + '</span>';
        });
        faceHtml += '</span>';
      }

      var buf = [];
      for (var i = 1; i <= MAX_NUM; i++) {
        var path = '/' + g.prefix + '-' + i + '.html';
        var label;
        if (g.faceClass) {
          label = labelPrefix + faceHtml + ' -' + i + ' - ';
        } else {
          label = g.prefix + '-' + i + ' - ';
        }
        var aClass = g.linkClass ? ' class="' + g.linkClass + '"' : '';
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

    // ---------- 2. 动态插入弹窗 HTML ----------
    (function ensureModal() {
      if (!modalId || document.getElementById(modalId)) return;
      var html =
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

    // ---------- 3. 名字缓存 / 渲染 ----------
    var NAMES = {};

    function normalizePath(p) {
      p = String(p || '').replace(/^\//, '').replace(/\.html?$/i, '');
      return '/' + p + '.html';
    }
    function applyNames() {
      var scope = '[data-list-key="' + listKey + '"] .list-item-name[data-path]';
      document.querySelectorAll(scope).forEach(function(el) {
        var path = normalizePath(el.getAttribute('data-path'));
        var name = NAMES[path];
        el.textContent = (name && String(name).length) ? name : '[No Data]';
      });
    }
    function loadNames() {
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

    // ---------- 4. 弹窗逻辑 ----------
    (function bindModal() {
      var modalEl   = document.getElementById(modalId);
      var pathInput = document.getElementById(pathId);
      var nameInput = document.getElementById(nameId);
      var errEl     = document.getElementById(errId);
      var cancelBtn = document.getElementById(cancelId);
      var submitBtn = document.getElementById(submitId);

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
        var btn = e.target && e.target.closest && e.target.closest('#' + toggleId);
        if (!btn) return;
        e.preventDefault();
        var cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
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
        var cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
        if (!cu) { if (window.fw.openAuth) window.fw.openAuth('login'); return; }

        var rawPath = pathInput.value.trim().replace(/\.html?$/i, '');
        var name    = nameInput.value.trim();

        if (!rawPath) { showError('请填写文件名', 'path'); pathInput.focus(); return; }
        if (!/^[a-zA-Z0-9_\-%:\.]+$/.test(rawPath)) {
          showError('文件名只能包含字母、数字、下划线、连字符、点、冒号和百分号', 'path');
          pathInput.focus(); return;
        }
        if (name.length > 100) {
          showError('名称不能超过 100 个字符', 'name');
          nameInput.focus(); return;
        }

        var fullPath = '/' + rawPath + '.html';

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
            var np = normalizePath(fullPath);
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