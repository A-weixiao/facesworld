// 自定义下拉组件：替换原生 <select> 的外观
// 保留原 <select>（隐藏），.value 和 change 事件仍有效
(function () {
  'use strict';

  function initOne(select) {
    if (select.dataset.fwSelectReady) return;
    select.dataset.fwSelectReady = '1';

    // 创建 wrapper 和 UI
    const wrap = document.createElement('span');
    wrap.className = 'fw-select';

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'fw-select-trigger';

    const label = document.createElement('span');
    label.className = 'fw-select-label';

    const arrow = document.createElement('span');
    arrow.className = 'fw-select-arrow';
    arrow.innerHTML =
      '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">' +
        '<path d="M1.5 3.5L5 7L8.5 3.5" fill="none" stroke="currentColor" ' +
          'stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '</svg>';

    trigger.appendChild(label);
    trigger.appendChild(arrow);

    const menu = document.createElement('ul');
    menu.className = 'fw-select-menu';
    menu.setAttribute('role', 'listbox');

    wrap.appendChild(trigger);
    wrap.appendChild(menu);
    select.parentNode.insertBefore(wrap, select);
    wrap.appendChild(select);

    select.hidden = true;

    function rebuildOptions() {
      menu.innerHTML = '';
      Array.from(select.options).forEach(function (opt) {
        const li = document.createElement('li');
        li.className = 'fw-select-option';
        li.setAttribute('role', 'option');
        li.dataset.value = opt.value;
        li.textContent = opt.textContent;
        if (opt.value === select.value) {
          li.classList.add('is-selected');
          li.setAttribute('aria-selected', 'true');
        }
        li.addEventListener('click', function (e) {
          e.stopPropagation();
          if (select.value !== opt.value) {
            select.value = opt.value;
            select.dispatchEvent(new Event('change', { bubbles: true }));
          }
          updateLabel();
          close();
        });
        menu.appendChild(li);
      });
      updateLabel();
    }

    function updateLabel() {
      const opt = select.options[select.selectedIndex];
      label.textContent = opt ? opt.textContent : '';
      const lis = menu.querySelectorAll('.fw-select-option');
      lis.forEach(function (li) {
        const on = li.dataset.value === select.value;
        li.classList.toggle('is-selected', on);
        if (on) li.setAttribute('aria-selected', 'true');
        else li.removeAttribute('aria-selected');
      });
    }

    function open() {
      closeAllExcept(wrap);
      wrap.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');
    }

    function close() {
      wrap.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
    }

    function toggle() {
      if (wrap.classList.contains('is-open')) close();
      else open();
    }

    trigger.addEventListener('click', function (e) {
      e.stopPropagation();
      toggle();
    });

    // select 原生的 value 被程序改动时同步 UI
    // （比如 update-preferences 成功后重置）
    const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    if (desc && desc.set) {
      Object.defineProperty(select, 'value', {
        get: desc.get,
        set: function (v) {
          desc.set.call(this, v);
          updateLabel();
        },
        configurable: true
      });
    }

    // 监听 option 变更（沙盒站动态加板式列表时用到）
    const mo = new MutationObserver(function () {
      rebuildOptions();
    });
    mo.observe(select, { childList: true });

    rebuildOptions();
  }

  function closeAllExcept(except) {
    document.querySelectorAll('.fw-select.is-open').forEach(function (el) {
      if (el === except) return;
      el.classList.remove('is-open');
      const t = el.querySelector('.fw-select-trigger');
      if (t) t.setAttribute('aria-expanded', 'false');
    });
  }

  document.addEventListener('click', function () { closeAllExcept(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeAllExcept();
  });

  function initAll(root) {
    const scope = root || document;
    scope.querySelectorAll(
      'select.settings-select, .sb-input-wrap select, .sort-select-wrapper select'
    ).forEach(initOne);
  }

  window.fwSelect = { init: initAll, initOne: initOne };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { initAll(); });
  } else {
    initAll();
  }
})();