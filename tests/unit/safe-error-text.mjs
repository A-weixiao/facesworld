// safeErrorText：内部错误不泄露 schema
//
// 端点 catch 里原先是 `error: e.message`，而 e 可能是 D1 的原生错误：
//   D1_ERROR: no such column: style_plugin_id
// 攻击者构造一次失败请求就能摸清表结构。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { safeErrorText } from '../../functions/_lib/util.js';

test('D1 的 schema 信息被替换', function () {
  const cases = [
    'D1_ERROR: no such column: style_plugin_id',
    'D1_ERROR: no such table: user_plugins',
    'D1_ERROR: UNIQUE constraint failed: users.username',
    'SQLITE_CONSTRAINT: FOREIGN KEY constraint failed',
    'D1_ERROR: syntax error near "SELEC"',
  ];

  for (const raw of cases) {
    const out = safeErrorText(new Error(raw));
    assert.equal(
      out.indexOf('style_plugin_id'),
      -1,
      raw + ' 里的列名泄露了',
    );
    assert.equal(out.indexOf('D1_ERROR'), -1, raw + ' 里的错误类型泄露了');
    assert.equal(out.indexOf('user_plugins'), -1, raw + ' 里的表名泄露了');
    // 应当给出可读的替代文案
    assert.match(out, /服务器内部错误/, '应替换为通用文案，实际: ' + out);
  }
});

test('JSON 解析错误不把响应体带出去', function () {
  const raw = 'Unexpected token \'<\', "<html><body>Internal" is not valid JSON';
  const out = safeErrorText(new Error(raw));
  assert.equal(out.indexOf('<html>'), -1, 'HTML 片段泄露了');
  assert.equal(out.indexOf('Unexpected token'), -1);
  assert.match(out, /无法解析/);
});

test('网络错误替换为可读文案', function () {
  for (const raw of ['fetch failed', 'ECONNRESET', 'The operation was aborted']) {
    const out = safeErrorText(new Error(raw));
    assert.equal(out.indexOf(raw), -1, raw + ' 原样返回了');
  }
});

test('中文业务文案原样透传', function () {
  // 端点自己写的提示都是中文，必须原样给用户看
  const cases = [
    '只有草稿作者或站长可以编辑',
    '板式展示页不可编辑',
    '文件缺少 STYLE_START / STYLE_END 标记',
    '内容不能为空。如需清空页面，请至少保留页面骨架。',
  ];
  for (const msg of cases) {
    assert.equal(safeErrorText(new Error(msg)), msg, msg + ' 被误改了');
  }
});

test('纯英文运行时异常不直接给用户', function () {
  const cases = [
    'Cannot read properties of undefined (reading \'id\')',
    'x is not a function',
    'Maximum call stack size exceeded',
  ];
  for (const raw of cases) {
    const out = safeErrorText(new Error(raw));
    assert.equal(out.indexOf(raw), -1, raw + ' 原样返回了');
    assert.match(out, /服务器内部错误/);
  }
});

test('非 Error 对象也能处理', function () {
  assert.match(safeErrorText('D1_ERROR: no such column: x'), /服务器内部错误/);
  assert.equal(safeErrorText(null), '');
  assert.equal(safeErrorText(undefined), '');
});
