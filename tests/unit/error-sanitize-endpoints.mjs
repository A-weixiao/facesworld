// 收敛后：业务错误照常透传，内部错误被挡
//
// 这是本轮最大面积改动（91 处）的核心风险：如果误伤了中文业务文案，
// 用户会看到"服务器内部错误"而不是"只有作者可以编辑"。
//
// 做法：直接调用端点的 handler，喂一个会抛错的假 DB，看返回的 JSON。
import assert from 'node:assert/strict';
import { test } from 'node:test';

// 一个会抛 D1 风格错误的假 DB
function failingDb(message) {
  return {
    prepare() {
      return {
        bind() {
          return {
            first: async () => {
              throw new Error(message);
            },
            all: async () => {
              throw new Error(message);
            },
            run: async () => {
              throw new Error(message);
            },
          };
        },
        first: async () => {
          throw new Error(message);
        },
        all: async () => {
          throw new Error(message);
        },
        run: async () => {
          throw new Error(message);
        },
      };
    },
  };
}

test('端点遇到 D1 错误时不下发 schema', async function () {
  // cachedJson 用了 Cloudflare 的 caches.default，Node 里没有。
  // 桩一个永远 miss 的缓存，让 producer 真的被执行。
  const hadCaches = 'caches' in globalThis;
  if (!hadCaches) {
    globalThis.caches = {
      default: {
        match: async function () {
          return null;
        },
        put: async function () {
          return undefined;
        },
      },
    };
  }

  try {
    const { onRequestGet } = await import('../../functions/api/meta/roles.js');

    const ctx = {
      request: new Request('https://facesworld.gn0.cc/api/meta/roles'),
      env: { DB: failingDb('D1_ERROR: no such column: style_plugin_id') },
      waitUntil: function () {},
    };

    const resp = await onRequestGet(ctx);
    const text = await resp.text();
    const data = JSON.parse(text);

    console.log('  roles 端点返回: ' + JSON.stringify(data));

    assert.equal(resp.status, 500, 'DB 失败时应当是 500，而不是 200 + 空角色表');
    assert.equal(
      text.indexOf('style_plugin_id'),
      -1,
      '响应里泄露了列名：' + text,
    );
    assert.equal(text.indexOf('D1_ERROR'), -1, '响应里泄露了 D1 错误类型');
    // 应当给出可读文案
    assert.match(data.error || '', /[\u4e00-\u9fa5]/, '错误文案应为中文');
  } finally {
    if (!hadCaches) delete globalThis.caches;
  }
});

test('业务错误（中文）原样透传', async function () {
  const { safeErrorText } = await import('../../functions/_lib/util.js');

  // 这些是端点自己写的提示，必须一字不改地给用户
  const business = [
    '只有草稿作者或站长可以编辑',
    '该页面带骨架标记，只能通过 style / editable 区段写入',
    '页面已被他人修改，请刷新页面获取最新版本后再编辑。',
    '验证码已过期，请重新获取',
    '用户名需 3-20 个字符',
  ];

  for (const msg of business) {
    assert.equal(safeErrorText(new Error(msg)), msg, '业务文案被改写：' + msg);
  }
});
