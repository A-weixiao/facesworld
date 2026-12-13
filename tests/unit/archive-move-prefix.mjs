// 归档前缀必须在"移动"与"级联下推"两条路径上保持一致
//
// ── 为什么要有这个测试 ─────────────────────────────────────────
//
// 这个 bug 复发过两次，形态都是"两边各写一套前缀"：
//
//   第一次：page-rename.js 用下划线 old_ / trimmed_，move.js 手写连字符
//   第二次：page-rename.js 用连字符 old- / trimmed-，move.js 手写下划线
//
// 无论哪次，后果都一样：移动页面写出一种形态，而级联下推、侧栏链接、
// 幂等判断全都认另一种，于是产出孤儿文件。
//
// 现在前缀统一为下划线 old_ / trimmed_，且**不再兼容连字符**。
// 这个测试直接跑生产代码里的 computeNewPath（从源码抽出，配真实常量），
// 断言三件事：
//   1. 移动的结果可被 pushDownName 继续处理（同一套命名体系）
//   2. 任何输入都不会产出连字符前缀
//   3. move.js 里没有硬编码的前缀字面量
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

test('前缀常量是下划线', function () {
  assert.equal(ARCHIVE_PREFIX, 'old_');
  assert.equal(RETIRED_PREFIX, 'trimmed_');
});

test('普通页面挂上下划线前缀', function () {
  assert.equal(computeNewPath('hub.html', 'old'), 'old_hub.html');
  assert.equal(computeNewPath('hub.html', 'trimmed'), 'trimmed_hub.html');
  assert.equal(computeNewPath('regions.html', 'old'), 'old_regions.html');
});

test('已带前缀的文件被归一，不产生双层前缀', function () {
  assert.equal(computeNewPath('old_hub.html', 'trimmed'), 'trimmed_hub.html');
  assert.equal(computeNewPath('trimmed_hub.html', 'old'), 'old_hub.html');
});

test('已在目标状态时返回 null（幂等）', function () {
  assert.equal(computeNewPath('old_hub.html', 'old'), null);
  assert.equal(computeNewPath('trimmed_hub.html', 'trimmed'), null);
});

test('多层前缀被剥干净', function () {
  assert.equal(computeNewPath('old_old_hub.html', 'trimmed'), 'trimmed_hub.html');
  assert.equal(computeNewPath('old_old_old_hub.html', 'old'), null);
});

test('子目录与草稿', function () {
  assert.equal(computeNewPath('sandbox/x.html', 'old'), 'sandbox/old_x.html');
  assert.equal(computeNewPath('drafts/x.html', 'old'), null);
});

test('移动的结果能被 pushDownName 继续处理（同一套命名体系）', function () {
  // 这条是核心：两个函数各自对、但合起来不对，正是上次的情况。
  const moved = computeNewPath('hub.html', 'old');
  assert.equal(pushDownName(moved), 'old_old_hub.html');

  const moved2 = computeNewPath('hub.html', 'trimmed');
  assert.equal(pushDownName(moved2), 'old_hub.html');
});

test('任何输入都不产出连字符前缀', function () {
  const inputs = [
    'hub.html',
    'old_hub.html',
    'trimmed_hub.html',
    'old_old_hub.html',
    'sandbox/x.html',
  ];
  for (const input of inputs) {
    for (const target of ['old', 'trimmed']) {
      const got = computeNewPath(input, target);
      if (got === null) continue;
      const name = got.split('/').pop();
      assert.ok(
        !/^(old|trimmed)-/.test(name),
        '产出连字符前缀：' + input + ' → ' + target + ' = ' + got,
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

  assert.equal(
    /['"](old_|trimmed_)['"]/.test(code),
    false,
    'move.js 里出现了硬编码的前缀字符串，应当改用 ARCHIVE_PREFIX / RETIRED_PREFIX',
  );
  assert.equal(
    /['"](old-|trimmed-)['"]/.test(code),
    false,
    'move.js 里出现了连字符前缀字符串，前缀已统一为下划线',
  );
});
