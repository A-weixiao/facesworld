import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(new URL('../../js/fw-events.js', import.meta.url), 'utf8');

function runClick(action, target, fw = {}) {
  const listeners = {};
  const button = {
    tagName: 'BUTTON',
    getAttribute(name) {
      return name === 'data-fw-on' ? action : null;
    },
    closest() {
      return null;
    },
  };
  const document = {
    activeElement: null,
    documentElement: {},
    addEventListener(name, callback) {
      listeners[name] = callback;
    },
    querySelector(selector) {
      return selector === '[data-fw-tabs]' ? null : target;
    },
    querySelectorAll(selector) {
      return selector === '[data-fw-tabs]' ? [] : [target];
    },
  };
  const window = {
    addEventListener() {},
    fw,
  };

  class MutationObserver {
    observe() {}
  }

  vm.runInNewContext(SOURCE, { window, document, MutationObserver, console, setTimeout });
  listeners.click({
    target: {
      closest(selector) {
        return selector === '[data-fw-on]' ? button : null;
      },
    },
    preventDefault() {},
  });
}

test('attr preset blocks script-capable attributes and dangerous URLs', () => {
  for (const action of [
    'attr|#target|href|javascript:alert(1)',
    'attr|#target|onerror|alert(1)',
    'attr|#target|srcdoc|<script>alert(1)</script>',
  ]) {
    const target = {
      tagName: 'A',
      setAttribute() {
        assert.fail('unsafe attribute action was executed: ' + action);
      },
    };
    runClick(action, target);
  }

  const image = {
    tagName: 'IMG',
    setAttribute() {
      assert.fail('unsafe image URL was accepted');
    },
  };
  runClick('attr|#target|src|javascript:alert(1)', image);
});

test('attr preset still supports safe image source changes but not script sources', () => {
  const image = { tagName: 'IMG', attrs: {}, setAttribute(name, value) { this.attrs[name] = value; } };
  runClick('attr|#target|src|/images/new.png', image);
  assert.equal(image.attrs.src, '/images/new.png');

  const script = { tagName: 'SCRIPT', setAttribute() { assert.fail('script src was changed'); } };
  runClick('attr|#target|src|/js/fw-events.js', script);
});

test('style preset blocks cssText and executable URL values', () => {
  const cssTextTarget = { tagName: 'DIV', style: {} };
  runClick('style|#target|cssText|position:fixed', cssTextTarget);
  assert.equal(cssTextTarget.style.cssText, undefined);

  const urlTarget = { tagName: 'DIV', style: {} };
  runClick('style|#target|backgroundImage|url(javascript:alert(1))', urlTarget);
  assert.equal(urlTarget.style.backgroundImage, undefined);

  const safeTarget = { tagName: 'DIV', style: {} };
  runClick('style|#target|transform|rotate(90deg)', safeTarget);
  assert.equal(safeTarget.style.transform, 'rotate(90deg)');

  const textTarget = { tagName: 'DIV', style: {} };
  runClick('style|#target|content|"metadata:"', textTarget);
  assert.equal(textTarget.style.content, '"metadata:"');
});

test('dialog preset only opens and closes dialog elements', () => {
  let opened = 0;
  let closed = 0;
  const dialog = {
    tagName: 'DIALOG',
    open: false,
    showModal() {
      this.open = true;
      opened++;
    },
    close() {
      this.open = false;
      closed++;
    },
  };

  runClick('dialog|#help|open', dialog);
  runClick('dialog|#help|close', dialog);
  assert.equal(opened, 1);
  assert.equal(closed, 1);

  const other = { tagName: 'DIV', showModal() { assert.fail('non-dialog was opened'); } };
  runClick('dialog|#help|open', other);
});

test('copy-from copies only text content or an input value', async () => {
  const copied = [];
  const fw = {
    util: {
      copyText(text) {
        copied.push(text);
        return Promise.resolve();
      },
    },
  };
  const source = { textContent: '  Sample text  ', value: 'sample-value' };

  runClick('copy-from|#source|text', source, fw);
  runClick('copy-from|#source|value', source, fw);
  runClick('copy-from|#source|html', source, fw);
  await Promise.resolve();

  assert.deepEqual(copied, ['  Sample text  ', 'sample-value']);
});

test('tabs initialize accessibly and support arrow, Home and End keys', () => {
  const attributes = (initial) => ({ ...initial });
  const panelA = {
    attrs: attributes({ role: 'tabpanel' }),
    hidden: false,
    getAttribute(name) { return this.attrs[name] ?? null; },
  };
  const panelB = {
    attrs: attributes({ role: 'tabpanel' }),
    hidden: true,
    getAttribute(name) { return this.attrs[name] ?? null; },
  };
  let focused = null;
  const root = {
    querySelectorAll(selector) {
      return selector === '[data-fw-tab]' ? [tabA, tabB] : [];
    },
    contains(el) {
      return el === panelA || el === panelB;
    },
  };
  const makeTab = (id, panelId, selected) => ({
    tagName: 'BUTTON',
    disabled: false,
    attrs: attributes({
      id,
      'data-fw-tab': panelId,
      'aria-selected': selected ? 'true' : 'false',
    }),
    closest(selector) {
      if (selector === '[data-fw-tab]') return this;
      return selector === '[data-fw-tabs]' ? root : null;
    },
    getAttribute(name) { return this.attrs[name] ?? null; },
    setAttribute(name, value) { this.attrs[name] = value; },
    focus() { focused = this; },
  });
  const tabA = makeTab('tab-a', 'panel-a', true);
  const tabB = makeTab('tab-b', 'panel-b', false);
  const listeners = {};
  const document = {
    activeElement: null,
    documentElement: {},
    addEventListener(name, callback) {
      (listeners[name] ||= []).push(callback);
    },
    querySelectorAll(selector) {
      return selector === '[data-fw-tabs]' ? [root] : [];
    },
    getElementById(id) {
      return id === 'panel-a' ? panelA : id === 'panel-b' ? panelB : null;
    },
  };
  const window = { addEventListener() {}, fw: {} };
  class MutationObserver {
    observe() {}
  }

  vm.runInNewContext(SOURCE, { window, document, MutationObserver, console, setTimeout });
  assert.equal(panelA.hidden, false);
  assert.equal(panelB.hidden, true);
  assert.equal(tabA.getAttribute('tabindex'), '0');
  assert.equal(tabB.getAttribute('tabindex'), '-1');

  const arrowEvent = { key: 'ArrowRight', target: tabA, preventDefault() { this.prevented = true; } };
  listeners.keydown.forEach((listener) => listener(arrowEvent));
  assert.equal(arrowEvent.prevented, true);
  assert.equal(focused, tabB);
  assert.equal(tabB.getAttribute('aria-selected'), 'true');
  assert.equal(panelB.hidden, false);

  const homeEvent = { key: 'Home', target: tabB, preventDefault() {} };
  listeners.keydown.forEach((listener) => listener(homeEvent));
  assert.equal(focused, tabA);

  const endEvent = { key: 'End', target: tabA, preventDefault() {} };
  listeners.keydown.forEach((listener) => listener(endEvent));
  assert.equal(focused, tabB);
});

test('tabindex scopes restrict keyboard shortcuts to focused descendants', () => {
  const actionButton = {
    attrs: { 'data-fw-key': 'e', 'data-fw-on': 'add|#door|open' },
    __fwKeys: new Set(),
    closest(selector) {
      return selector === '[data-fw-scope]' ? scope : null;
    },
    getAttribute(name) { return this.attrs[name] ?? null; },
  };
  const scope = {
    hasAttribute(name) { return name === 'tabindex'; },
    contains(el) { return el === focusedElement; },
    querySelectorAll() { return [{ classList: { add() {}, remove() {}, toggle() {} } }]; },
  };
  let focusedElement = null;
  const listeners = {};
  const document = {
    activeElement: null,
    documentElement: {},
    addEventListener(name, callback) {
      (listeners[name] ||= []).push(callback);
    },
    querySelectorAll(selector) {
      return selector === '[data-fw-tabs]' ? [] : [actionButton];
    },
  };
  const window = { addEventListener() {}, fw: {} };
  class MutationObserver {
    observe() {}
  }
  vm.runInNewContext(SOURCE, { window, document, MutationObserver, console, setTimeout });

  let prevented = false;
  focusedElement = {};
  document.activeElement = focusedElement;
  listeners.keydown.forEach((listener) =>
    listener({
      key: 'e',
      code: 'KeyE',
      target: actionButton,
      preventDefault() { prevented = true; },
    }),
  );
  assert.equal(actionButton.__fwKeys.has('e'), true);
  assert.equal(prevented, false);

  actionButton.__fwKeys.clear();
  focusedElement = {};
  document.activeElement = {};
  listeners.keydown.forEach((listener) =>
    listener({ key: 'e', code: 'KeyE', target: actionButton, preventDefault() {} }),
  );
  assert.equal(actionButton.__fwKeys.has('e'), false);
});
