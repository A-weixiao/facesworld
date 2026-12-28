// 随机跳转路径解析的单元测试
//
// 跑法：node --test tests/unit/random-redirect.mjs
//
// 背景：线上 D1 的 pages 记录还是旧文件名 /theme-moonlight.html，
// 而仓库文件已改成 theme_moonlight.html。randomRedirect 必须把旧板式
// 路径解析到现名，否则会跳到 404。这里直接加载真实的 js/content.js，
// 只把 DOM、sessionStorage 与 fetch 打桩。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(new URL('../../js/content.js', import.meta.url), 'utf8');

function makeEnv(pages, options = {}) {
  const replaced = [];
  const status = { textContent: '正在跳转…' };
  let fetched = null;

  // content.js 除随机跳转外还挂着更新轮询等定时器，测试结束需要清掉，
  // 否则 Node 进程会一直等到下一次轮询才退出。
  const timers = new Set();
  const testSetTimeout = function (fn, ms) {
    const handle = setTimeout(function () {
      timers.delete(handle);
      fn();
    }, ms);
    timers.add(handle);
    return handle;
  };
  const testClearTimeout = function (handle) {
    timers.delete(handle);
    clearTimeout(handle);
  };

  const fakeElement = function () {
    return {
      className: '',
      innerHTML: '',
      style: { display: '' },
      querySelector() {
        return {};
      },
    };
  };

  const document = {
    addEventListener() {},
    getElementById(id) {
      return id === 'randomStatus' ? status : null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    createElement() {
      return fakeElement();
    },
    body: {
      appendChild() {},
    },
    hidden: false,
    readyState: 'complete',
  };

  const sessionStorage = {
    getItem() {
      return null;
    },
    setItem(_key, value) {
      if (options.onCacheWrite) options.onCacheWrite(value);
    },
  };

  const location = {
    hostname: 'facesworld.gn0.cc',
    origin: 'https://facesworld.gn0.cc',
    pathname: '/random-theme',
    replace(url) {
      replaced.push(url);
    },
  };

  const fetchWithFallback = async function () {
    fetched = pages;
    return { ok: true, data: { pages }, isFallback: false };
  };

  const window = {
    fw: { fetchWithFallback },
    location,
    addEventListener() {},
  };

  vm.runInNewContext(SOURCE, {
    window,
    document,
    sessionStorage,
    fetch: async function () {
      throw new Error('不应直接调用 fetch');
    },
    console,
    setTimeout: testSetTimeout,
    clearTimeout: testClearTimeout,
    location,
  });

  const cleanup = function () {
    timers.forEach(function (handle) {
      clearTimeout(handle);
    });
    timers.clear();
  };

  return { fw: window.fw, replaced, status, fetched, cleanup };
}

async function runRandomRedirect(pages, tag = '板式') {
  const env = makeEnv(pages);
  env.fw.randomRedirect(tag, 'randomStatus', { excludeTags: ['管理', '总览'] });
  // 等待 fetchWithFallback 的 then 链执行完
  await new Promise((resolve) => setTimeout(resolve, 0));
  env.cleanup();
  return env;
}

test('旧板式路径 /theme-<id>.html 解析到 theme_<id>.html', async () => {
  const env = await runRandomRedirect([
    { path: '/theme-moonlight.html', tags: ['功能', '板式'] },
  ]);
  assert.deepEqual(env.replaced, ['/theme_moonlight.html']);
});

test('ID 内部的连字符保留：theme-faces-world -> theme_faces-world', async () => {
  const env = await runRandomRedirect([
    { path: '/theme-faces-world.html', tags: ['功能', '板式'] },
  ]);
  assert.deepEqual(env.replaced, ['/theme_faces-world.html']);
});

test('旧的无后缀地址 /theme-<id> 同样解析', async () => {
  const env = await runRandomRedirect([{ path: '/theme-moonlight', tags: ['板式'] }]);
  assert.deepEqual(env.replaced, ['/theme_moonlight']);
});

test('已迁到下划线的路径不再重复改写', async () => {
  const env = await runRandomRedirect([
    { path: '/theme_faces-world.html', tags: ['功能', '板式'] },
  ]);
  assert.deepEqual(env.replaced, ['/theme_faces-world.html']);
});

test('普通页面路径保持原样，不被 theme 规则误伤', async () => {
  const env = await runRandomRedirect([{ path: '/regions.html', tags: ['区域'] }], '区域');
  assert.deepEqual(env.replaced, ['/regions.html']);
});

test('即使候选里出现了 theme- 名字，非板式随机也不改写', async () => {
  const env = await runRandomRedirect(
    [{ path: '/theme-moonlight.html', tags: ['其他'] }],
    '其他',
  );
  assert.deepEqual(env.replaced, ['/theme-moonlight.html']);
});
