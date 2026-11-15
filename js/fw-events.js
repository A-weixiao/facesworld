// 声明式事件总线
// 依赖：fw.ui / fw.util
//
// 让创作者用 HTML 属性实现交互，无需编写任何 JavaScript。
// 所有动作都在白名单内，审核时只需检查 data-fw-on 的值。
//
// 用法：
//   <button data-fw-on="toggle|#panel|hidden">折叠</button>
//   <button data-fw-on="add|#panel|visible">显示</button>
//   <button data-fw-on="remove|#panel|visible">隐藏</button>
//   <button data-fw-on="scroll|#section-2">滚到第二段</button>
//   <button data-fw-on="scroll|#section-2|80">带 80px 偏移的滚动</button>
//   <button data-fw-on="copy|要复制的文本">复制（点击后自动提示）</button>
//   <button data-fw-on="attr|#img|src|new.png">替换图片路径</button>
//   <button data-fw-on="style|#box|transform|rotate(90deg)">旋转盒子</button>
//
//   作用域（同页有多个组件时避免选择器冲突）：
//   <div data-fw-scope>
//     <button data-fw-on="toggle|#panel|hidden">折叠</button>
//     <div id="panel">...</div>
//   </div>
//
//   键盘（一次性触发）：
//   <button data-fw-key="e" data-fw-on="toggle|#door|open">按 E 开门</button>
//   <button data-fw-key="arrowup" data-fw-key-prevent="1" data-fw-on="scroll|#top">跳到顶部</button>
//
//   键盘（局部生效）：
//   如果希望按键盘只触发特定区域内的逻辑，给父容器加 data-fw-scope 并加上 tabindex="0"，系统会自动判断焦点是否在其中。
//
//   动作白名单：toggle / add / remove / scroll / copy / attr / style
//   新增动作时同步更新 functions/api/review-info.js 的 FW_ALLOWED_ACTIONS

(function M_content_events() {
  'use strict';

  // 重复引入保护
  if (window.__fwEventsInited) return;
  window.__fwEventsInited = true;

  const FW_ALLOWED_ACTIONS = ['toggle', 'add', 'remove', 'scroll', 'copy', 'attr', 'style'];

  // ============================================================
  // 工具函数
  // ============================================================

  function getScope(el) {
    return el.closest('[data-fw-scope]') || document;
  }

  // classList.add 一次只接受一个 token，这里支持 "a b c" 的写法
  function applyClasses(els, cls, action) {
    if (!cls) return;
    const classes = cls.split(/\s+/).filter(Boolean);
    for (let i = 0; i < els.length; i++) {
      for (let j = 0; j < classes.length; j++) {
        const c = classes[j];
        if (action === 'add') els[i].classList.add(c);
        else if (action === 'remove') els[i].classList.remove(c);
        else els[i].classList.toggle(c);
      }
    }
  }

  function isInInput() {
    const a = document.activeElement;
    if (!a) return false;
    const tag = a.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return a.isContentEditable === true;
  }

  function getPressedKeys(e) {
    const keys = [];
    if (e.key && e.key.length === 1) keys.push(e.key.toLowerCase());
    if (e.code) {
      let c = e.code;
      if (c.indexOf('Key') === 0) c = c.slice(3).toLowerCase();
      else if (c.indexOf('Digit') === 0) c = c.slice(5);
      else if (c.indexOf('Numpad') === 0) c = 'numpad' + c.slice(6).toLowerCase();
      else c = c.toLowerCase();
      if (keys.indexOf(c) === -1) keys.push(c);
    }
    return keys;
  }

  // ============================================================
  // 动作执行
  // ============================================================

  function executeAction(actionStr, sourceEl) {
    const parts = String(actionStr || '').split('|');
    const action = (parts[0] || '').trim().toLowerCase();
    if (!action || FW_ALLOWED_ACTIONS.indexOf(action) === -1) return;

    const scope = getScope(sourceEl);

    try {
      switch (action) {
        case 'toggle':
        case 'add':
        case 'remove': {
          const target = (parts[1] || '').trim();
          const cls = (parts[2] || '').trim();
          if (!target) return;
          const els = scope.querySelectorAll(target);
          applyClasses(els, cls, action);
          break;
        }
        case 'scroll': {
          const target = (parts[1] || '').trim();
          const offset = parseInt(parts[2], 10) || 0;
          if (!target) return;
          const el = scope.querySelector(target);
          if (el) {
            const rect = el.getBoundingClientRect();
            const top = window.scrollY + rect.top - offset;
            window.scrollTo({ top: top, behavior: 'smooth' });
          }
          break;
        }
        case 'copy': {
          const text = parts.slice(1).join('|');
          if (!text) return;
          if (window.fw && window.fw.util && window.fw.util.copyText) {
            window.fw.util
              .copyText(text)
              .then(function () {
                // 局部反馈：临时改变按钮文字（比弹窗体验更好）
                if (sourceEl && sourceEl.tagName === 'BUTTON') {
                  const oldText = sourceEl.textContent;
                  sourceEl.textContent = '已复制';
                  sourceEl.disabled = true;
                  setTimeout(function () {
                    sourceEl.textContent = oldText;
                    sourceEl.disabled = false;
                  }, 1500);
                } else {
                  if (window.fw.ui) window.fw.ui.alert('已复制', { type: 'success' });
                }
              })
              .catch(function () {
                if (window.fw.ui) window.fw.ui.alert('复制失败，请手动复制', { type: 'error' });
              });
          }
          break;
        }
        case 'attr': {
          const target = (parts[1] || '').trim();
          const attrName = (parts[2] || '').trim();
          const attrVal = parts.slice(3).join('|').trim();
          if (!target || !attrName) return;
          // 安全拦截：禁止修改以 on 开头的事件属性
          if (attrName.toLowerCase().indexOf('on') === 0) return;
          const els = scope.querySelectorAll(target);
          for (let i = 0; i < els.length; i++) els[i].setAttribute(attrName, attrVal);
          break;
        }
        case 'style': {
          const target = (parts[1] || '').trim();
          const styleProp = (parts[2] || '').trim();
          const styleVal = parts.slice(3).join('|').trim();
          if (!target || !styleProp) return;
          // 安全拦截：禁止修改危险样式
          const dangerous = ['position', 'z-index', 'display', 'visibility'];
          if (dangerous.indexOf(styleProp.toLowerCase()) !== -1) return;
          const els = scope.querySelectorAll(target);
          for (let i = 0; i < els.length; i++) els[i].style[styleProp] = styleVal;
          break;
        }
      }
    } catch (e) {
      console.warn('[fw-events] 执行失败:', actionStr, e.message);
    }
  }

  // ============================================================
  // 点击
  // ============================================================

  document.addEventListener('click', function (e) {
    const el = e.target.closest && e.target.closest('[data-fw-on]');
    if (!el) return;

    if (el.tagName === 'A') {
      const href = el.getAttribute('href');
      if (!href || href === '#' || href === 'javascript:;' || href === 'javascript:void(0)') {
        e.preventDefault();
      }
    }

    const action = el.getAttribute('data-fw-on');
    if (action) executeAction(action, el);
  });

  // ============================================================
  // 键盘索引
  // ============================================================

  let keyIndex = null;
  let holdIndex = null;

  function buildIndex(attr) {
    const map = new Map();
    const els = document.querySelectorAll('[' + attr + ']');
    for (let i = 0; i < els.length; i++) {
      const list = (els[i].getAttribute(attr) || '').toLowerCase().split(/\s+/);
      for (let j = 0; j < list.length; j++) {
        const k = list[j];
        if (!k) continue;
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(els[i]);
      }
    }
    return map;
  }

  function getKeyIndex() {
    if (!keyIndex) keyIndex = buildIndex('data-fw-key');
    return keyIndex;
  }

  function getHoldIndex() {
    if (!holdIndex) holdIndex = buildIndex('data-fw-key-hold');
    return holdIndex;
  }

  // 只监听 childList / subtree；不监听 attributes，避免 class 切换自触发
  const mo = new MutationObserver(function () {
    keyIndex = null;
    holdIndex = null;
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });

  // 判断键盘事件是否允许在此元素上触发（局部作用域限制）
  function isKeyAllowed(el) {
    const scope = el.closest('[data-fw-scope]');
    if (!scope) return true; // 全局元素始终允许
    // 如果元素在作用域内，且作用域带有 data-fw-key-local 属性
    // 则只有当焦点在这个 scope 内时才触发
    if (scope.hasAttribute('data-fw-key-local')) {
      return scope.contains(document.activeElement);
    }
    return true;
  }

  // ============================================================
  // 键盘：一次性触发与按住触发
  // ============================================================

  document.addEventListener('keydown', function (e) {
    if (isInInput()) return;

    const pressed = getPressedKeys(e);
    if (!pressed.length) return;

    let shouldPrevent = false;

    const idx = getKeyIndex();
    for (let i = 0; i < pressed.length; i++) {
      const list = idx.get(pressed[i]);
      if (!list) continue;
      for (let j = 0; j < list.length; j++) {
        const el = list[j];
        if (!isKeyAllowed(el)) continue; // 局部作用域检查

        if (!el.__fwKeys) el.__fwKeys = new Set();
        if (el.__fwKeys.has(pressed[i])) continue;
        el.__fwKeys.add(pressed[i]);

        if (el.getAttribute('data-fw-key-prevent') === '1') shouldPrevent = true;

        const action = el.getAttribute('data-fw-on');
        if (action) executeAction(action, el);
      }
    }

    // 按住触发
    const hIdx = getHoldIndex();
    for (let i = 0; i < pressed.length; i++) {
      const list = hIdx.get(pressed[i]);
      if (!list) continue;
      for (let j = 0; j < list.length; j++) {
        const el = list[j];
        if (!isKeyAllowed(el)) continue;

        if (!el.__fwKeys) el.__fwKeys = new Set();
        if (el.__fwKeys.has(pressed[i])) continue;
        el.__fwKeys.add(pressed[i]);

        if (el.getAttribute('data-fw-key-prevent') === '1') shouldPrevent = true;

        const targetSel = el.getAttribute('data-fw-key-hold-target');
        const cls = el.getAttribute('data-fw-key-hold-class');
        if (!targetSel || !cls) continue;
        try {
          const scope = getScope(el);
          applyClasses(scope.querySelectorAll(targetSel), cls, 'add');
        } catch (err) {
          /* selector 非法，静默 */
        }
      }
    }

    if (shouldPrevent) e.preventDefault();
  });

  document.addEventListener('keyup', function (e) {
    const pressed = getPressedKeys(e);
    if (!pressed.length) return;

    const idx = getKeyIndex();
    for (let i = 0; i < pressed.length; i++) {
      const list = idx.get(pressed[i]);
      if (!list) continue;
      for (let j = 0; j < list.length; j++) {
        if (list[j].__fwKeys) list[j].__fwKeys.delete(pressed[i]);
      }
    }

    const hIdx = getHoldIndex();
    for (let i = 0; i < pressed.length; i++) {
      const list = hIdx.get(pressed[i]);
      if (!list) continue;
      for (let j = 0; j < list.length; j++) {
        const el = list[j];
        if (el.__fwKeys) el.__fwKeys.delete(pressed[i]);

        const targetSel = el.getAttribute('data-fw-key-hold-target');
        const cls = el.getAttribute('data-fw-key-hold-class');
        if (!targetSel || !cls) continue;
        try {
          const scope = getScope(el);
          applyClasses(scope.querySelectorAll(targetSel), cls, 'remove');
        } catch (err) {}
      }
    }
  });

  // ============================================================
  // 状态清理：blur / visibilitychange / pagehide
  // ============================================================

  function releaseAll() {
    document.querySelectorAll('[data-fw-key]').forEach(function (el) {
      if (el.__fwKeys) el.__fwKeys.clear();
    });

    document.querySelectorAll('[data-fw-key-hold]').forEach(function (el) {
      if (el.__fwKeys) el.__fwKeys.clear();
      const targetSel = el.getAttribute('data-fw-key-hold-target');
      const cls = el.getAttribute('data-fw-key-hold-class');
      if (!targetSel || !cls) return;
      try {
        const scope = getScope(el);
        applyClasses(scope.querySelectorAll(targetSel), cls, 'remove');
      } catch (err) {}
    });
  }

  window.addEventListener('blur', releaseAll);
  window.addEventListener('pagehide', releaseAll);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) releaseAll();
  });
})();
