// 站点配置的单一来源：_lib/sites.js
//
// 决策文档 3.3 的硬要求：站点清单以中间件为唯一来源，新增站点只改一处。
// 这里钉住：
//   · SUB_SITES 的 key 是域名前缀（不含 main —— 主站没有前缀）
//   · 每个站都有 displayName，且 /api/sites 原样返回（含主站）
//   · 中间件确实从 _lib/sites.js 引入，不再自己写死一份
//
// 用法：node --test tests/unit/sites-config.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');

import { SUB_SITES, MAIN_SITE, listSites } from '../../functions/_lib/sites.js';
import { onRequestGet as sitesGet } from '../../functions/api/sites.js';

globalThis.caches = { default: { match: async () => null, put: async () => {} } };

test('SUB_SITES 的 key 是域名前缀，不含 main', function () {
  assert.equal(Object.prototype.hasOwnProperty.call(SUB_SITES, 'main'), false);
  for (const k of ['sandbox', 'download', 'admin', 'other']) {
    assert.ok(SUB_SITES[k], '缺少子站 ' + k);
  }
});

test('每个子站都有 dirs 与 displayName', function () {
  for (const [k, v] of Object.entries(SUB_SITES)) {
    assert.ok(Array.isArray(v.dirs) && v.dirs.length > 0, k + ' 缺少 dirs');
    assert.ok(typeof v.displayName === 'string' && v.displayName.length > 0, k + ' 缺少 displayName');
  }
});

test('主站单独一条，不进 SUB_SITES', function () {
  assert.equal(MAIN_SITE.prefix, 'main');
  assert.ok(typeof MAIN_SITE.displayName === 'string' && MAIN_SITE.displayName.length > 0);
});

test('listSites 返回主站 + 四个子站', function () {
  const sites = listSites();
  assert.equal(sites.length, 5);
  assert.equal(sites[0].prefix, 'main');
  assert.equal(sites[0].displayName, MAIN_SITE.displayName);
  for (const s of sites) {
    assert.ok(typeof s.prefix === 'string' && typeof s.displayName === 'string');
  }
});

test('/api/sites 返回全部站点（含主站）', async function () {
  const res = await sitesGet({ request: new Request('https://main.facesworld.gn0.cc/api/sites') });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(Array.isArray(data.sites), '应返回 sites 数组');
  assert.equal(data.sites.length, 5);
  const prefixes = data.sites.map((s) => s.prefix);
  assert.deepEqual(prefixes, ['main', 'sandbox', 'download', 'admin', 'other']);
});

test('中间件从 _lib/sites.js 引入 SUB_SITES，不再写死一份', function () {
  const mw = fs.readFileSync(path.join(SITE, 'functions', '_middleware.js'), 'utf8');
  assert.match(mw, /import\s*\{\s*SUB_SITES\s*\}\s*from\s*'\.\/_lib\/sites\.js'/);
  // 旧的写死定义应已删除
  assert.equal(/const SUB_SITES = \{/.test(mw), false, '中间件里还有写死的 SUB_SITES');
});

test('前端侧栏不再引用已删的 /users 搜索入口', function () {
  const ls = fs.readFileSync(path.join(SITE, 'js', 'layout-sites.js'), 'utf8');
  assert.equal(/href="\/users"/.test(ls), false, '侧栏里还有 /users 链接（用户搜索页已删）');
  assert.equal(/href="\/users"/.test(ls), false);
});
