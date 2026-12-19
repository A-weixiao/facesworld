// /api/search 的 prefix 参数：站点过滤必须在 SQL 里
//
// 决策文档 3.5 的硬要求：三条 SQL 都是 LIMIT 50 在数据库侧截断，
// 如果先拿 50 条再在前端按前缀过滤，主站占满配额时沙盒的 4 条永远拿不到。
// 所以过滤必须下推到 SQL —— 这个测试钉住这一点。
//
// 用法：node --test tests/unit/search-prefix.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { onRequestGet } from '../../functions/api/search/index.js';

// 假 D1：记录每条 SQL 与绑定值，按 SQL 里的条件返回数据。
function fakeDb(pages) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        bind(...args) {
          calls.push({ sql, args });
          return {
            all: async () => {
              // 简化执行：按 SQL 里出现的 LIKE 条件过滤
              let rows = pages.slice();
              const likeArgs = args.filter((a) => typeof a === 'string' && a.includes('%'));
              if (/pages_fts/.test(sql)) {
                // FTS 表不存在，让调用方走下一级
                throw new Error('no such table: pages_fts');
              }
              // 标题/标签 LIKE
              if (/LOWER\(title\) LIKE/.test(sql)) {
                const titlePat = likeArgs[0] || '%';
                const tagPat = likeArgs[1] || '%';
                rows = rows.filter(
                  (r) =>
                    r.title.toLowerCase().includes(titlePat.replace(/%/g, '').toLowerCase()) ||
                    (r.tags || []).join(',').toLowerCase().includes(tagPat.replace(/%/g, '').toLowerCase()),
                );
              }
              // 前缀条件
              if (/path LIKE \?/.test(sql)) {
                const prefixArg = args[args.length - 1];
                const p = prefixArg.replace(/%/g, '');
                rows = rows.filter((r) => r.path.startsWith(p));
              }
              // 主站：NOT LIKE 各子站目录
              if (/p\.path NOT LIKE/.test(sql)) {
                for (const dir of ['sandbox', 'admin', 'drafts', 'download', 'other']) {
                  rows = rows.filter((r) => !r.path.startsWith('/' + dir + '/'));
                }
              }
              return { results: rows.slice(0, 50) };
            },
          };
        },
        all: async () => ({ results: [] }),
      };
    },
  };
}

function fakeEnv(pages) {
  return { DB: fakeDb(pages) };
}

function makeRequest(query) {
  return new Request('https://main.facesworld.gn0.cc/api/search' + query);
}

// 全局 stub caches（cachedJson 用 caches.default）
globalThis.caches = { default: { match: async () => null, put: async () => {} } };

const PAGES = [
  { path: '/regions.html', title: '区域', tags: ['区域'], date: '2026-01-01' },
  { path: '/sandbox/index.html', title: '沙盒区域', tags: [], date: '2026-01-02' },
  { path: '/admin/index.html', title: '管理区域', tags: [], date: '2026-01-03' },
];

test('不带 prefix 时不过滤站点（兼容旧调用）', async () => {
  const env = fakeEnv(PAGES);
  const res = await onRequestGet({ request: makeRequest('?q=区域'), env });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.results.length, 3);
});

test('prefix=sandbox 只返回沙盒站页面', async () => {
  const env = fakeEnv(PAGES);
  const res = await onRequestGet({ request: makeRequest('?q=区域&prefix=sandbox'), env });
  const data = await res.json();
  assert.equal(data.results.length, 1);
  assert.equal(data.results[0].path, '/sandbox/index.html');
});

test('prefix=main 排除所有子站目录', async () => {
  const env = fakeEnv(PAGES);
  const res = await onRequestGet({ request: makeRequest('?q=区域&prefix=main'), env });
  const data = await res.json();
  assert.equal(data.results.length, 1);
  assert.equal(data.results[0].path, '/regions.html');
});

test('prefix 过滤下推到 SQL（条件出现在语句里）', async () => {
  const env = fakeEnv(PAGES);
  await onRequestGet({ request: makeRequest('?q=区域&prefix=sandbox'), env });
  const used = env.DB.calls.some(
    (c) => /path LIKE \?/.test(c.sql) && c.args.some((a) => a === '/sandbox/%'),
  );
  assert.ok(used, 'SQL 里没有出现 path LIKE ? 与前缀绑定值：' + JSON.stringify(env.DB.calls.map((c) => c.sql)));
});

test('不认识的 prefix 当作不过滤', async () => {
  const env = fakeEnv(PAGES);
  const res = await onRequestGet({ request: makeRequest('?q=区域&prefix=nope'), env });
  const data = await res.json();
  assert.equal(data.results.length, 3);
});

test('空 q 直接返回空结果', async () => {
  const env = fakeEnv(PAGES);
  const res = await onRequestGet({ request: makeRequest('?q='), env });
  const data = await res.json();
  assert.deepEqual(data.results, []);
  assert.equal(data.mode, 'empty');
});
