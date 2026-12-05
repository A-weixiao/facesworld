// 归档前缀必须在"移动"与"级联下推"两条路径上保持一致
//
// ── 为什么要有这个测试 ─────────────────────────────────────────
//
// 这个 bug 复发过一次：
//
//   page-rename.js 统一到连字符 old- / trimmed-
//   move.js 同时手写着一套下划线 old_ / trimmed_
//
// 于是"移动页面"写出 old_hub.html，而级联下推、侧栏链接（/old-hub）、
// 幂等判断全都看不见它。上一轮只改了 page-rename.js，没改真正的调用点，
// 于是修复只存在于一个副本里。
//
// 这个测试直接跑生产代码里的 computeNewPath（从源码抽出，配真实常量），
// 断言两件事：
//   1. 移动的结果可被 pushDownName 继续处理（同一套命名体系）
//   2. 任何输入都不会产出下划线前缀
//
// 用法：node --test tests/unit/archive-move-prefix.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ARCHIVE_PREFIX,
  RETIRED_PREFIX,
  pushDownName,
} from '../../functions/_lib/page-rename.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');

/**
 * 从 move.js 源码里抽出 computeNewPath，用真实常量执行。
 *
 * 不复制实现 —— 复制的话，生产代码改错了测试还是绿的，正是这个 bug
 * 上次逃过测试的原因。
 */
function loadComputeNewPath() {
  const src = fs.readFileSync(path.join(SITE, 'functions/api/page/move.js'), 'utf8');
  const start = src.indexOf('function computeNewPath');
  assert.notEqual(start, -1, 'move.js 里找不到 computeNewPath');

  const end = src.indexOf('\n}', start) + 2;
  const fnSrc = src.slice(start, end);

  // eslint-disable-next-line no-new-func
  const factory = new Function(
    'ARCHIVE_PREFIX',
    'RETIRED_PREFIX',
    fnSrc + '\nreturn computeNewPath;',
  );
  return factory(ARCHIVE_PREFIX, RETIRED_PREFIX);
}

const computeNewPath = loadComputeNewPath();

test('前缀常量是连字符（与仓库里的真实归档文件一致）', function () {
  assert.equal(ARCHIVE_PREFIX, 'old-');
  assert.equal(RETIRED_PREFIX, 'trimmed-');
});

test('普通页面挂上连字符前缀', function () {
  assert.equal(computeNewPath('hub.html', 'old'), 'old-hub.html');
  assert.equal(computeNewPath('hub.html', 'trimmed'), 'trimmed-hub.html');
  assert.equal(computeNewPath('regions.html', 'old'), 'old-regions.html');
});

test('历史下划线文件被归一，不产生双层前缀', function () {
  // 这是上次漏掉的边界：统一前缀之前写的 old_hub.html
  assert.equal(computeNewPath('old_hub.html', 'old'), 'old-hub.html');
  assert.equal(computeNewPath('trimmed_hub.html', 'trimmed'), 'trimmed-hub.html');
  assert.equal(computeNewPath('old_hub.html', 'trimmed'), 'trimmed-hub.html');
});

test('已在目标状态时返回 null（幂等）', function () {
  assert.equal(computeNewPath('old-hub.html', 'old'), null);
  assert.equal(computeNewPath('trimmed-hub.html', 'trimmed'), null);
});

test('换档时正确改前缀', function () {
  assert.equal(computeNewPath('old-hub.html', 'trimmed'), 'trimmed-hub.html');
  assert.equal(computeNewPath('trimmed-hub.html', 'old'), 'old-hub.html');
});

test('多层前缀被剥干净', function () {
  assert.equal(computeNewPath('old-old-hub.html', 'trimmed'), 'trimmed-hub.html');
  assert.equal(computeNewPath('old-old-old-hub.html', 'old'), null);
});

test('子目录与草稿', function () {
  assert.equal(computeNewPath('sandbox/x.html', 'old'), 'sandbox/old-x.html');
  assert.equal(computeNewPath('drafts/x.html', 'old'), null);
});

test('移动的结果能被 pushDownName 继续处理（同一套命名体系）', function () {
  // 这条是核心：两个函数各自对、但合起来不对，正是上次的情况。
  const moved = computeNewPath('hub.html', 'old');
  assert.equal(pushDownName(moved), 'old-old-hub.html');

  const moved2 = computeNewPath('hub.html', 'trimmed');
  assert.equal(pushDownName(moved2), 'old-hub.html');
});

test('任何输入都不产出下划线前缀', function () {
  const inputs = [
    'hub.html',
    'old_hub.html',
    'trimmed_hub.html',
    'old-hub.html',
    'trimmed-hub.html',
    'old-old-hub.html',
    'old_old_hub.html',
    'sandbox/x.html',
  ];
  for (const input of inputs) {
    for (const target of ['old', 'trimmed']) {
      const got = computeNewPath(input, target);
      if (got === null) continue;
      const name = got.split('/').pop();
      assert.ok(
        !/^(old_|trimmed_)/.test(name),
        '产出下划线前缀：' + input + ' → ' + target + ' = ' + got,
      );
    }
  }
});

test('move.js 里没有硬编码的前缀字面量', function () {
  // 防的是"下次又有人在这里手写一套"
  const src = fs.readFileSync(path.join(SITE, 'functions/api/page/move.js'), 'utf8');
  const code = src
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n');

  // 允许出现在剥离历史前缀的正则里（那是唯一合法用途），
  // 但不允许出现 `'old_'` / `'trimmed_'` 这样的字符串拼接。
  assert.equal(
    /['"](old_|trimmed_)['"]/.test(code),
    false,
    'move.js 里出现了硬编码的前缀字符串，应当改用 ARCHIVE_PREFIX / RETIRED_PREFIX',
  );
});
