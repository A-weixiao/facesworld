// 归档前缀与级联链
//
// 仓库里真实的归档文件是连字符形态：trimmed-hub.html、old-hub.html。
// 代码曾经用下划线（old_），于是：
//   · trimmed-hub.html 匹配不上 'trimmed_' 规则，退化成 old_trimmed-hub.html
//   · 级联探测永远看不到已存在的 old-hub.html，每次都当空位

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pushDownName } from '../../functions/_lib/page-rename.js';

test('trimmed-x 降级为 old-x（连字符）', function () {
  assert.equal(pushDownName('trimmed-hub.html'), 'old-hub.html');
  assert.equal(pushDownName('trimmed-abc.html'), 'old-abc.html');
});

test('保留目录前缀', function () {
  assert.equal(pushDownName('sandbox/trimmed-hub.html'), 'sandbox/old-hub.html');
  assert.equal(pushDownName('drafts/trimmed-x.html'), 'drafts/old-x.html');
});

test('已归档的继续下推（old-x → old-old-x）', function () {
  assert.equal(pushDownName('old-hub.html'), 'old-old-hub.html');
  assert.equal(pushDownName('old-old-hub.html'), 'old-old-old-hub.html');
});

test('普通页面降级为 old-x', function () {
  assert.equal(pushDownName('hub.html'), 'old-hub.html');
  assert.equal(pushDownName('regions.html'), 'old-regions.html');
});

test('不再产生下划线形态', function () {
  const cases = [
    'trimmed-hub.html',
    'hub.html',
    'old-hub.html',
    'sandbox/trimmed-x.html',
  ];
  for (const c of cases) {
    const out = pushDownName(c);
    const base = out.slice(out.lastIndexOf('/') + 1);
    assert.equal(
      base.indexOf('_'),
      -1,
      c + ' → ' + out + '：归档名里出现了下划线',
    );
  }
});

test('.htm 后缀同样处理', function () {
  assert.equal(pushDownName('trimmed-x.htm'), 'old-x.htm');
});

test('与仓库真实文件名对上', function () {
  // 这是这条修复的意义：仓库里就摆着 trimmed-hub.html 与 old-hub.html
  assert.equal(pushDownName('trimmed-hub.html'), 'old-hub.html');
});
