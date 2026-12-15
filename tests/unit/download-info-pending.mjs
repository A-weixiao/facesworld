// /api/downloads/info 的待审可见性
//
// 审核台要看待审资源的详情，而公开接口只返回 approved 的记录。
// 修法是在同一个端点上开一个仅审核员可用的 includePending=1 分支。
//
// 这个测试钉住三件事：
//   1. 审核员带 includePending=1 能拿到 pending 记录（缺陷已修）
//   2. 普通用户带 includePending=1 拿不到（不会变成越权读）
//   3. 不带参数 / 带错参数 仍然只看 approved（公开语义没变）
//
// 用法：node tests/unit/download-info-pending.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { onRequestGet } from '../../functions/api/downloads/info.js';

const PENDING = {
  id: 'dl-1',
  name: '测试资源',
  version: 'v1.0.0',
  status: 'pending',
  parent_id: null,
  dependencies_json: '[]',
  assets_json: '[]',
  text_intro: '介绍',
  text_license: '',
  source_code_url: '',
};

// 假 D1：SELECT 里有没有 status = 'approved' 决定返回什么；
// 查 sessions 的那条 SQL 按传入的用户返回会话行。
function fakeDb(record, user) {
  return {
    prepare(sql) {
      return {
        bind() {
          return {
            first: async function () {
              if (/FROM sessions s JOIN users u/.test(sql)) {
                if (!user) return null;
                return {
                  token: 'tok',
                  expires_at: new Date(Date.now() + 86400000).toISOString(),
                  id: user.id,
                  username: user.username,
                  is_owner: user.is_owner ? 1 : 0,
                  is_admin: user.is_admin ? 1 : 0,
                  mute_until: 0,
                  ban_until: 0,
                  last_active_at: 0,
                  trusted: 0,
                  email: '',
                  created_at: 0,
                };
              }
              if (/FROM user_emails/.test(sql)) return null;
              if (/status = 'approved'/.test(sql)) {
                // 公开查询：只认 approved
                return record.status === 'approved' ? { ...record } : null;
              }
              // 审核员查询：不做状态过滤
              return record ? { ...record } : null;
            },
            all: async function () {
              return { results: [] };
            },
          };
        },
        first: async function () {
          return null;
        },
        all: async function () {
          return { results: [] };
        },
      };
    },
  };
}

// 假 env：DB 按用户返回；FAKE_USER 控制会话是否能查到
function fakeEnv(user) {
  return {
    DB: fakeDb(PENDING, user),
  };
}

function makeRequest(query, withCookie) {
  const headers = new Headers();
  // getUserFromRequest 读的是 sid
  if (withCookie) headers.set('Cookie', 'sid=tok');
  return new Request('https://main.facesworld.gn0.cc/api/downloads/info' + query, { headers });
}

const ADMIN = { id: 7, username: 'admin', is_admin: true, is_owner: false };
const OWNER = { id: 1, username: 'owner', is_admin: false, is_owner: true };
const USER = { id: 9, username: 'someone', is_admin: false, is_owner: false };

test('管理员带 includePending=1 能拿到 pending 记录', async () => {
  const res = await onRequestGet({
    request: makeRequest('?includePending=1&id=dl-1', true),
    env: fakeEnv(ADMIN),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.record.status, 'pending');
});

test('站长带 includePending=1 也能拿到 pending 记录', async () => {
  const res = await onRequestGet({
    request: makeRequest('?includePending=1&id=dl-1', true),
    env: fakeEnv(OWNER),
  });
  assert.equal(res.status, 200);
});

test('普通用户带 includePending=1 拿不到 pending 记录', async () => {
  const res = await onRequestGet({
    request: makeRequest('?includePending=1&id=dl-1', true),
    env: fakeEnv(USER),
  });
  assert.equal(res.status, 404);
});

test('普通访问（无 includePending）仍只看 approved', async () => {
  const res = await onRequestGet({
    request: makeRequest('?id=dl-1'),
    env: fakeEnv(null),
  });
  assert.equal(res.status, 404);
});

test('带 includePending=1 但查不到用户时退回公开视图', async () => {
  // 没有 session 时 getUserFromRequest 返回 null → canSeePending 为 false
  const res = await onRequestGet({
    request: makeRequest('?includePending=1&id=dl-1'),
    env: fakeEnv(null),
  });
  assert.equal(res.status, 404);
});

test('缺少 id 报 400', async () => {
  const res = await onRequestGet({
    request: makeRequest(''),
    env: fakeEnv(null),
  });
  assert.equal(res.status, 400);
});
