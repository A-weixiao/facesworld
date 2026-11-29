// admin 子站鉴权：登录后的正向路径
//
// 上一条回归测试只证明了"访客进不去"。但这类改动的典型翻车是反向的：
// 鉴权提前之后把**管理员自己**也挡在外面，或者把静态资源一并挡掉，
// 管理界面裸奔 / 直接 403。
//
// 这里用假 DB 喂一个已登录的管理员，验证：
//   1. 管理员能进 /users（修的那条路径）
//   2. 普通用户进不去
//   3. 站长（is_owner）能进
//   4. 管理员的静态资源也正常
//
// 用法：node --test tests/unit/admin-authz-logged-in.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { onRequest } from '../../functions/_middleware.js';

/**
 * 假 D1：只认 getUserFromRequest 执行的那两条 SQL。
 *
 * 用 SQL 内容而不是精确字符串匹配：auth.js 里的语句是多行拼接的，
 * 精确匹配会让这个测试在无关的格式改动上碎掉。
 */
function fakeDb(user) {
  return {
    prepare(sql) {
      const head = sql.replace(/\s+/g, ' ').trim().slice(0, 60);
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
                  trusted: user.trusted ? 1 : 0,
                  email: user.email || '',
                  created_at: 0,
                };
              }
              if (/FROM user_emails/.test(sql)) return null;
              return null;
            },
            run: async function () {
              return { success: true };
            },
          };
        },
        first: async function () {
          return null;
        },
        run: async function () {
          return { success: true };
        },
        _sql: head,
      };
    },
  };
}

function makeContext(url, user) {
  return {
    request: new Request(url, { headers: { Cookie: user ? 'sid=tok' : '' } }),
    env: {
      BASE_DOMAIN: 'facesworld.gn0.cc',
      MAINTENANCE_MODE: 'off',
      DB: fakeDb(user),
    },
    waitUntil: function () {},
    next: async function () {
      return new Response('<html><body>ADMIN-PAGE</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    },
  };
}

const ADMIN = { id: 2, username: 'mod', is_admin: true, is_owner: false };
const OWNER = { id: 1, username: 'owner', is_admin: false, is_owner: true };
const NORMAL = { id: 9, username: 'someone', is_admin: false, is_owner: false };

const ADMIN_HOST = 'https://admin.facesworld.gn0.cc';

test('管理员登录后能进 /users（修复没有把管理员挡在外面）', async function () {
  const resp = await onRequest(makeContext(ADMIN_HOST + '/users', ADMIN));
  assert.equal(resp.status, 200, '管理员被挡了，返回 ' + resp.status);
});

test('管理员能进其余管理页', async function () {
  for (const p of ['/', '/review', '/moderation', '/system', '/admin-guide', '/stats']) {
    const resp = await onRequest(makeContext(ADMIN_HOST + p, ADMIN));
    assert.notEqual(resp.status, 403, '管理员访问 ' + p + ' 被 403 了');
  }
});

test('站长（is_owner）同样能进', async function () {
  const resp = await onRequest(makeContext(ADMIN_HOST + '/users', OWNER));
  assert.equal(resp.status, 200);
});

test('普通登录用户进不去（不是"登录了就能进"）', async function () {
  for (const p of ['/', '/users', '/review']) {
    const resp = await onRequest(makeContext(ADMIN_HOST + p, NORMAL));
    assert.equal(resp.status, 403, '普通用户访问 ' + p + ' 得到 ' + resp.status + '，应为 403');
  }
});

test('管理员的静态资源不受影响', async function () {
  for (const p of ['/review.css', '/app.js', '/css/common.css', '/js/boot.js']) {
    const resp = await onRequest(makeContext(ADMIN_HOST + p, ADMIN));
    assert.notEqual(resp.status, 403, p + ' 被 403 了');
  }
});

test('匿名访客访问静态资源仍放行（页面能加载才有机会提示登录）', async function () {
  const resp = await onRequest(makeContext(ADMIN_HOST + '/review.css', null));
  assert.notEqual(resp.status, 403);
});
