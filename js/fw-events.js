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
//   <button data-fw-on="copy-from|#invite-code|value">复制输入框内容</button>
//   <button data-fw-on="dialog|#help|open">打开说明</button>
//   <button data-fw-on="attr|#img|src|new.png">替换图片路径</button>
//   <button data-fw-on="style|#box|transform|rotate(90deg)">旋转盒子</button>
//
//   标签页：容器用 data-fw-tabs，按钮用 data-fw-tab 指向面板 id
//   <div data-fw-tabs>
//     <div role="tablist" aria-label="示例">
//       <button type="button" role="tab" id="tab-a" aria-controls="panel-a" data-fw-tab="panel-a" aria-selected="true">A</button>
//       <button type="button" role="tab" id="tab-b" aria-controls="panel-b" data-fw-tab="panel-b" aria-selected="false">B</button>
//     </div>
//     <section id="panel-a" role="tabpanel" aria-labelledby="tab-a">A 内容</section>
//     <section id="panel-b" role="tabpanel" aria-labelledby="tab-b" hidden>B 内容</section>
//   </div>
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
//   如果希望快捷键只在特定区域内触发，给父容器加 data-fw-scope 和 tabindex="0"。
//
//   动作白名单：toggle / add / remove / scroll / copy / copy-from / dialog / attr / style
//   新增动作时同步更新 functions/api/review/info.js 的 FW_ALLOWED_ACTIONS

(function M_content_events() {
  'use strict';

  // 重复引入保护
  if (window.__fwEventsInited) return;
  window.__fwEventsInited = true;

  const FW_ALLOWED_ACTIONS = [
    'toggle',
    'add',
    'remove',
    'scroll',
    'copy',
    'copy-from',
    'dialog',
    'attr',
    'style',
  ];
  const FW_BLOCKED_ATTRS = new Set([
    'action',
    'formaction',
    'href',
    'srcdoc',
    'srcset',
    'style',
    'xlink:href',
  ]);
  const FW_MEDIA_SRC_TAGS = new Set(['IMG', 'SOURCE', 'VIDEO', 'AUDIO', 'TRACK']);

  function isSafeUrl(value) {
    const normalized = String(value || '')
      .replace(/[\u0000-\u0020]+/g, '')
      .toLowerCase();
    return !/^(?:javascript|vbscript|data):/.test(normalized);
  }

  function isSafeStyleValue(value) {
    const normalized = String(value || '')
      .replace(/[\u0000-\u0020]+/g, '')
      .toLowerCase();
    return (
      !/(?:^|[^a-z0-9_-])(?:javascript|vbscript|data):/.test(normalized) &&
      !/expression\s*\(/.test(normalized)
    );
  }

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

  function getTabs(root) {
    return Array.from(root.querySelectorAll('[data-fw-tab]'))
      .filter(function (tab) {
        return tab.tagName === 'BUTTON' && tab.closest('[data-fw-tabs]') === root;
      })
      .map(function (tab) {
        const panelId = (tab.getAttribute('data-fw-tab') || '').trim();
        const panel = panelId && document.getElementById(panelId);
        if (!panel || !root.contains(panel) || panel.getAttribute('role') !== 'tabpanel') return null;
        return { tab, panel };
      })
      .filter(Boolean);
  }

  function activateTab(tab, shouldFocus) {
    const root = tab.closest('[data-fw-tabs]');
    if (!root) return false;
    const tabs = getTabs(root);
    const active = tabs.find(function (item) {
      return item.tab === tab;
    });
    if (!active) return false;

    tabs.forEach(function (item) {
      const selected = item === active;
      item.tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      item.tab.setAttribute('tabindex', selected ? '0' : '-1');
      item.panel.hidden = !selected;
    });
    if (shouldFocus && tab.focus) tab.focus();
    return true;
  }

  function initializeTabs(root) {
    const containers = root.querySelectorAll('[data-fw-tabs]');
    for (let i = 0; i < containers.length; i++) {
      const tabs = getTabs(containers[i]);
      const selected = tabs.find(function (item) {
        return item.tab.getAttribute('aria-selected') === 'true';
      });
      if (tabs.length) activateTab((selected || tabs[0]).tab, false);
    }
  }

  function copyText(text, sourceEl) {
    if (!text || !window.fw || !window.fw.util || !window.fw.util.copyText) return;
    window.fw.util
      .copyText(text)
      .then(function () {
        if (sourceEl && sourceEl.tagName === 'BUTTON') {
          const oldText = sourceEl.textContent;
          sourceEl.textContent = '已复制';
          sourceEl.disabled = true;
          setTimeout(function () {
            sourceEl.textContent = oldText;
            sourceEl.disabled = false;
          }, 1500);
        } else if (window.fw.ui) {
          window.fw.ui.alert('已复制', { type: 'success' });
        }
      })
      .catch(function () {
        if (window.fw.ui) window.fw.ui.alert('复制失败，请手动复制', { type: 'error' });
      });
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
          copyText(text, sourceEl);
          break;
        }
        case 'copy-from': {
          const target = (parts[1] || '').trim();
          const mode = (parts[2] || 'text').trim().toLowerCase();
          if (!target || !['text', 'value'].includes(mode)) return;
          const el = scope.querySelector(target);
          if (!el) return;
          const text = mode === 'value' ? ('value' in el ? String(el.value || '') : '') : el.textContent;
          copyText(text, sourceEl);
          break;
        }
        case 'dialog': {
          const target = (parts[1] || '').trim();
          const command = (parts[2] || '').trim().toLowerCase();
          if (!target || !['open', 'close'].includes(command)) return;
          const dialog = scope.querySelector(target);
          if (!dialog || dialog.tagName !== 'DIALOG') return;
          if (command === 'open' && !dialog.open && dialog.showModal) dialog.showModal();
          if (command === 'close' && dialog.open && dialog.close) dialog.close();
          break;
        }
        case 'attr': {
          const target = (parts[1] || '').trim();
          const attrName = (parts[2] || '').trim();
          const normalizedAttrName = attrName.toLowerCase();
          const attrVal = parts.slice(3).join('|').trim();
          if (!target || !attrName) return;
          if (
            normalizedAttrName.indexOf('on') === 0 ||
            FW_BLOCKED_ATTRS.has(normalizedAttrName)
          ) {
            return;
          }
          const els = scope.querySelectorAll(target);
          for (let i = 0; i < els.length; i++) {
            if (
              normalizedAttrName === 'src' &&
              (!FW_MEDIA_SRC_TAGS.has(els[i].tagName) || !isSafeUrl(attrVal))
            ) {
              continue;
            }
            els[i].setAttribute(attrName, attrVal);
          }
          break;
        }
        case 'style': {
          const target = (parts[1] || '').trim();
          const styleProp = (parts[2] || '').trim();
          const styleVal = parts.slice(3).join('|').trim();
          if (!target || !styleProp) return;
          const dangerous = ['position', 'z-index', 'display', 'visibility', 'csstext'];
          if (dangerous.indexOf(styleProp.toLowerCase()) !== -1) return;
          if (!isSafeStyleValue(styleVal)) return;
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
    const tab = e.target.closest && e.target.closest('[data-fw-tab]');
    if (tab && activateTab(tab, false)) {
      e.preventDefault();
    }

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

  document.addEventListener('keydown', function (e) {
    const tab = e.target.closest && e.target.closest('[data-fw-tab]');
    if (!tab) return;
    const root = tab.closest('[data-fw-tabs]');
    if (!root) return;
    const tabs = getTabs(root).filter(function (item) {
      return !item.tab.disabled;
    });
    const index = tabs.findIndex(function (item) {
      return item.tab === tab;
    });
    if (index < 0) return;

    let nextIndex = index;
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = tabs.length - 1;
    else return;

    e.preventDefault();
    activateTab(tabs[nextIndex].tab, true);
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
    initializeTabs(document);
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });
  initializeTabs(document);

  // 判断键盘事件是否允许在此元素上触发（局部作用域限制）
  function isKeyAllowed(el) {
    const scope = el.closest('[data-fw-scope]');
    if (!scope) return true; // 全局元素始终允许
    // 可聚焦作用域仅在焦点位于内部时响应；保留旧的显式局部标记。
    if (scope.hasAttribute('tabindex') || scope.hasAttribute('data-fw-key-local')) {
      return scope.contains(document.activeElement);
    }
    return true;
  }

  // ============================================================
  // 键盘：一次性触发与按住触发
  // ============================================================

  document.addEventListener('keydown', function (e) {
    if (e.target.closest && e.target.closest('[data-fw-tab]')) return;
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
