// bootstrap 不再下发完整邮箱
//
// 原实现：email: 完整地址、emails: [{email: 完整地址, …}]
// 注释却写着"只回显掩码，完整地址不下发"。
//
// 断言方式：不文本搜索（emailPenaltyStage({ email: primaryEmail })
// 那种传参也会被搜到），而是**真的跑一遍** getBootstrap 的响应构造逻辑 ——
// 用一个假 DB 喂数据，看返回的 JSON 里有没有完整地址。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(SITE, rel), 'utf8');

// 用户页面的交互代码已拆到 js/user-page/ 下，入口只有调度。
// 需要"整个用户页面"的源码时用这个读全。
function readUserPage() {
  const parts = [read('js/user-page.js')];
  const dir = path.join(SITE, 'js', 'user-page');
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.js')) parts.push(fs.readFileSync(p, 'utf8'));
    }
  };
  walk(dir);
  return parts.join('\n');
}

test('bootstrap 的响应里不含完整邮箱地址', async function () {
  const { onRequestGet } = await import('../../functions/api/account/bootstrap.js');

  const EMAIL = 'alice@example.com';

  // 假 D1：只实现 bootstrap 会走的三条查询
  function fakeDb() {
    return {
      prepare(sql) {
        return {
          bind() {
            return {
              first: async function () {
                if (/FROM users WHERE id/.test(sql)) {
                  // 含 style_plugin_id 的那条查询会先命中；两条都给同样的行
                  return {
                    id: 1, username: 'alice', bio: '', bio_css: '', avatar_url: null,
                    is_admin: 0, is_owner: 0, former_owner: 0, created_at: 1700000000000,
                    tab_size: 2, show_frame: 1, style_plugin_id: '', review_prefs: null,
                  };
                }
                if (/FROM user_emails/.test(sql)) return { email: EMAIL };
                if (/FROM meta/.test(sql)) return null;
                return null;
              },
              all: async function () {
                if (/FROM user_emails/.test(sql)) {
                  return { results: [{ email: EMAIL, is_primary: 1, created_at: 1700000000000 }] };
                }
                return { results: [] };
              },
              run: async function () {
                return { success: true };
              },
            };
          },
          first: async function () {
            return null;
          },
          all: async function () {
            return { results: [] };
          },
          run: async function () {
            return { success: true };
          },
        };
      },
    };
  }

  // 假请求：带一个有效的 sid cookie，让 getUserFromRequest 认为已登录
  const request = new Request('https://facesworld.gn0.cc/api/account/bootstrap', {
    headers: { Cookie: 'sid=testtoken' },
  });

  const ctx = {
    request,
    env: { DB: fakeDb() },
    waitUntil: function () {},
  };

  // getUserFromRequest 也要能拿到用户 —— 它查 sessions JOIN users
  const realDb = ctx.env.DB;
  ctx.env.DB = {
    prepare(sql) {
      if (/FROM sessions s JOIN users u/.test(sql)) {
        return {
          bind() {
            return {
              first: async function () {
                return {
                  token: 'testtoken',
                  expires_at: new Date(Date.now() + 86400000).toISOString(),
                  id: 1, username: 'alice',
                  is_owner: 0, is_admin: 0, mute_until: 0, ban_until: 0,
                  last_active_at: Date.now(), trusted: 0, email: '', created_at: 1700000000000,
                };
              },
            };
          },
        };
      }
      return realDb.prepare(sql);
    },
  };

  const resp = await onRequestGet(ctx);
  const text = await resp.text();

  console.log('  响应长度: ' + text.length + ' 字节');
  console.log('  含完整邮箱: ' + (text.indexOf(EMAIL) !== -1));

  assert.equal(
    text.indexOf(EMAIL),
    -1,
    'bootstrap 响应里出现了完整邮箱地址：' + text.slice(0, 300),
  );

  const data = JSON.parse(text);
  const u = data.user || {};
  assert.equal(u.emailMasked !== undefined, true, '缺少 emailMasked');
  assert.equal(u.emailBound, true, '缺少 emailBound');
});

test('前端用 emailBound 而不是 email 判断已绑定', function () {
  const src = read('js/account.js');
  const fnStart = src.indexOf('function maybeShowEmailReminder');
  assert.ok(fnStart !== -1, '找不到 maybeShowEmailReminder');
  const body = src.slice(fnStart, src.indexOf('\n  }', fnStart));

  // 排除注释行再判断 —— 说明"原本读的是 email"这句注释会一直留着
  const code = body
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('//') && !l.startsWith('*'))
    .join('\n');

  assert.match(code, /currentUser\.emailBound/, '没有用 emailBound');
  assert.equal(
    /currentUser\.email(?!Bound)\b/.test(code),
    false,
    '仍在读 currentUser.email（bootstrap 已不下发该字段，会永远 undefined）',
  );
});

test('user-page 仍然从专用端点拿邮箱列表', function () {
  const src = readUserPage();
  assert.match(src, /\/api\/account\/user-emails/, '没有调用 user-emails 端点');
});
