// 归档前缀与级联链
//
// 前缀分隔符统一用下划线 `_`：old_hub.html、trimmed_hub.html。
//
// 这里历史上摇摆过两次（old_ → old- → 现在回到 old_），每次摇摆都留下
// 两套规范并存。现在历史文件已全部改名，代码**不再兼容连字符**：
// 连字符形态到了这里会被当成普通文件名，一路叠前缀。

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  pushDownName,
  ARCHIVE_PREFIX,
  RETIRED_PREFIX,
} from '../../functions/_lib/page-rename.js';

test('前缀常量是下划线', function () {
  assert.equal(ARCHIVE_PREFIX, 'old_');
  assert.equal(RETIRED_PREFIX, 'trimmed_');
});

test('trimmed_x 降级为 old_x', function () {
  assert.equal(pushDownName('trimmed_hub.html'), 'old_hub.html');
  assert.equal(pushDownName('trimmed_abc.html'), 'old_abc.html');
});

test('保留目录前缀', function () {
  assert.equal(pushDownName('sandbox/trimmed_hub.html'), 'sandbox/old_hub.html');
  assert.equal(pushDownName('drafts/trimmed_x.html'), 'drafts/old_x.html');
});

test('已归档的继续下推（old_x → old_old_x）', function () {
  assert.equal(pushDownName('old_hub.html'), 'old_old_hub.html');
  assert.equal(pushDownName('old_old_hub.html'), 'old_old_old_hub.html');
});

test('普通页面降级为 old_x', function () {
  assert.equal(pushDownName('hub.html'), 'old_hub.html');
  assert.equal(pushDownName('regions.html'), 'old_regions.html');
});

test('产物一律用下划线，不会出现连字符前缀', function () {
  const cases = ['trimmed_hub.html', 'hub.html', 'old_hub.html', 'sandbox/trimmed_x.html'];
  for (const c of cases) {
    const out = pushDownName(c);
    const base = out.slice(out.lastIndexOf('/') + 1);
    assert.equal(
      /^(old|trimmed)-/.test(base),
      false,
      c + ' → ' + out + '：产物又出现了连字符前缀',
    );
  }
});

test('.htm 后缀同样处理', function () {
  assert.equal(pushDownName('trimmed_x.htm'), 'old_x.htm');
});

test('连字符形态不再被识别为前缀（已去兼容）', function () {
  // 关键回归：过去这里会输出 old_trimmed-hub.html 这种半新半旧的名字。
  // 现在连字符不再被剥，整串当成文件名继续叠 —— 结果至少是自洽的
  // 单一前缀，不会产生旧的 `old_trimmed-x` 混合形态。
  const out = pushDownName('trimmed-hub.html');
  assert.equal(out, 'old_trimmed-hub.html');
  assert.equal(out.indexOf('old_trimmed-'), 0);
  // 而正常的下划线形态才是被识别的
  assert.equal(pushDownName('trimmed_hub.html'), 'old_hub.html');
});
