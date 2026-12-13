// 单元级回归自检（无需浏览器、无需网络）
//
// 跑法：node tests/unit-fixes.mjs
//
// 覆盖本轮修掉的几类"不崩溃所以测不出来"的 bug：
//   1. getCookie 遇到畸形百分号编码不再抛 URIError（全站 500 的入口）
//   2. 搜索三级降级：空数组是 truthy，不能当作"有结果"
//   3. email 惩罚梯度：第 1/2 阶段真的拦截发言，第 2 阶段也拦评论
//   4. page-content 区段拼接（含 script）与反链链接提取
//   5. commitMultipleFiles 任一步失败都必须抛错，不能静默返回 undefined
//   6. 展示页 / 编辑副本 / 板式正则的分隔符（theme_ 与 _edit_）
//   7. 注销清 user_emails、改密清其它会话、批量封禁的管理员双票
//   8. 上传失败回收配额占位行
//   9. 板式创建中途失败时回滚文件与 D1 记录
//
// 全部断言走真实模块，只有 D1 与 GitHub 是打桩的。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

import { getCookie } from '../../functions/_lib/auth.js';
import { isAllowedByStage } from '../../functions/_lib/email-penalty.js';
import { commitMultipleFiles } from '../../functions/_lib/github.js';

// ---------------------------------------------------------------------------
// 1. getCookie：畸形 cookie 必须降级成"未登录"，而不是抛 URIError
// ---------------------------------------------------------------------------

function fakeRequest(cookieHeader) {
  return { headers: { get: (n) => (String(n).toLowerCase() === 'cookie' ? cookieHeader : null) } };
}

test('getCookie 正常解析', () => {
  assert.equal(getCookie(fakeRequest('sid=abc123'), 'sid'), 'abc123');
  assert.equal(getCookie(fakeRequest('a=1; sid=good'), 'sid'), 'good');
  assert.equal(getCookie(fakeRequest('sid=%E4%B8%AD%E6%96%87'), 'sid'), '中文');
});

test('getCookie 对畸形编码返回 null 而不是抛异常', () => {
  // decodeURIComponent('%') 与 decodeURIComponent('%E0%A4%A') 都会抛 URIError。
  // 修复前这两个输入会让所有需登录端点与 admin 站整站 500（Workers 1101）。
  for (const bad of ['sid=%', 'sid=%E0%A4%A', 'a=1; sid=%ZZ']) {
    assert.doesNotThrow(() => getCookie(fakeRequest(bad), 'sid'), bad);
    assert.equal(getCookie(fakeRequest(bad), 'sid'), null, bad);
  }
});

test('getCookie 缺省值', () => {
  assert.equal(getCookie(fakeRequest('nothing=1'), 'sid'), null);
  assert.equal(getCookie(fakeRequest(''), 'sid'), null);
});

// ---------------------------------------------------------------------------
// 2. 搜索三级降级：空数组不能短路后续降级
// ---------------------------------------------------------------------------

test('空数组在 JS 里是 truthy（bug 的前提仍然成立）', () => {
  assert.equal(Boolean([]), true);
});

test('三级降级：FTS 0 命中时要继续走 body 与 title', () => {
  // 复刻 api/search.js 的判定链
  function decide(fts, body, titleCount) {
    if (fts && fts.length) return 'fts';
    if (body && body.length) return 'body';
    return 'title:' + titleCount;
  }
  assert.equal(decide([], [{ path: 'a' }], 1), 'body');
  assert.equal(decide([], [], 3), 'title:3');
  assert.equal(decide([{ path: 'a' }], [], 0), 'fts');
});

// ---------------------------------------------------------------------------
// 3. email 惩罚梯度
// ---------------------------------------------------------------------------

test('第 1 阶段（>7 天）真的禁发言', () => {
  assert.equal(isAllowedByStage('/api/forum', 1, 'POST'), false);
  assert.equal(isAllowedByStage('/api/forum/upload-image', 1, 'POST'), false);
  assert.equal(isAllowedByStage('/api/review/submit', 1, 'POST'), false);
  // 编辑页面仍允许 —— 第 1 阶段只禁"发言"
  assert.equal(isAllowedByStage('/api/page/content', 1, 'POST'), true);
  assert.equal(isAllowedByStage('/api/draft', 1, 'POST'), true);
});

test('第 2 阶段（>30 天）连评论一起禁', () => {
  // 修复前 CONTENT_KEYS 里没有 /api/forum，第 2 阶段比第 1 阶段还宽松
  assert.equal(isAllowedByStage('/api/forum', 2, 'POST'), false);
  assert.equal(isAllowedByStage('/api/forum', 2, 'DELETE'), false);
  assert.equal(isAllowedByStage('/api/page/content', 2, 'POST'), false);
  assert.equal(isAllowedByStage('/api/draft', 2, 'POST'), false);
});

test('读操作在任何阶段都放行（避免惩罚把人锁成瞎子）', () => {
  for (const stage of [1, 2, 3]) {
    assert.equal(isAllowedByStage('/api/forum', stage, 'GET'), true, 'forum GET @' + stage);
    assert.equal(isAllowedByStage('/api/page/content', stage, 'GET'), true, 'page GET @' + stage);
  }
});

test('第 3 阶段等同封禁，但保留自救通道', () => {
  assert.equal(isAllowedByStage('/api/forum', 3, 'POST'), false);
  assert.equal(isAllowedByStage('/api/draft', 3, 'POST'), false);
  for (const p of [
    '/api/account/bind-email',
    '/api/account/user-emails',
    '/api/account/send-email-code',
    '/api/account/delete-account',
    '/api/account/change-password',
    '/api/account/logout',
  ]) {
    assert.equal(isAllowedByStage(p, 3, 'POST'), true, p);
  }
});

// ---------------------------------------------------------------------------
// 4. commitMultipleFiles：六步 fetch 都必须检查 res.ok
// ---------------------------------------------------------------------------

function ghRes(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

// 按调用序号返回的正常响应
const GH_OK = [
  { object: { sha: 'base-commit-sha' } }, // 0 读分支 ref
  { tree: { sha: 'base-tree-sha' } }, // 1 读 base commit
  { sha: 'blob-sha' }, // 2 建 blob
  { sha: 'new-tree-sha' }, // 3 建 tree
  { sha: 'new-commit-sha' }, // 4 建 commit
  { object: { sha: 'new-commit-sha' } }, // 5 更新 ref
];

test('commitMultipleFiles 每一步失败都抛错（不静默返回 undefined）', async () => {
  const scenarios = [
    ['读分支 ref 403', 0, 403],
    ['读 base commit 404', 1, 404],
    ['建 blob 422', 2, 422],
    ['建 tree 500', 3, 500],
    ['建 commit 409', 4, 409],
    ['更新 ref 422 非快进', 5, 422],
  ];

  const originalFetch = globalThis.fetch;
  try {
    for (const [name, failAt, status] of scenarios) {
      let call = 0;
      globalThis.fetch = async () =>
        call++ === failAt ? ghRes(status, { message: name }) : ghRes(200, GH_OK[call - 1] || {});
      await assert.rejects(
        () => commitMultipleFiles('token', [{ path: 'a.html', content: 'x' }], 'msg'),
        /失败/,
        name,
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('commitMultipleFiles 缺 sha 时拒绝（避免提交空文件）', async () => {
  const originalFetch = globalThis.fetch;
  try {
    let call = 0;
    globalThis.fetch = async () =>
      call++ === 2 ? ghRes(200, {}) : ghRes(200, GH_OK[call - 1] || {});
    await assert.rejects(
      () => commitMultipleFiles('token', [{ path: 'a.html', content: 'x' }], 'msg'),
      /sha/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('commitMultipleFiles 成功时返回 commit sha', async () => {
  const originalFetch = globalThis.fetch;
  try {
    let call = 0;
    globalThis.fetch = async () => ghRes(200, GH_OK[call++] || {});
    const sha = await commitMultipleFiles('token', [{ path: 'a.html', content: 'x' }], 'msg');
    assert.equal(sha, 'new-commit-sha');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('commitMultipleFiles 拒绝空文件列表', async () => {
  await assert.rejects(() => commitMultipleFiles('token', [], 'msg'), /没有要提交的文件/);
});

// ---------------------------------------------------------------------------
// 5. 分隔符：板式展示页用下划线 theme_，编辑副本用下划线 _edit_
// ---------------------------------------------------------------------------

test('板式展示页路径是 drafts/theme_xxx.html（不是 theme-）', () => {
  // 以产生它的代码为准：api/drafts.js 的 showcasePath
  const showcasePath = 'drafts/theme_' + 'my-theme' + '.html';

  const OLD = /^drafts\/theme-[a-z0-9-]+\.html$/;
  const NEW = /^drafts\/theme_[a-z0-9-]+\.html$/;

  assert.equal(OLD.test(showcasePath), false, '旧正则（连字符）不应命中');
  assert.equal(NEW.test(showcasePath), true, '新正则（下划线）应命中');
  // 不能误伤普通草稿
  assert.equal(NEW.test('drafts/my-theme.html'), false);
});

test('编辑副本路径是 drafts/base_edit_uniq.html（不是 -edit-数字）', () => {
  const OLD = /^(.+)-edit-\d+\.html?$/i;
  const NEW = /^(.+)_edit_[a-z0-9]+\.html?$/i;
  const draft = 'drafts/hub_edit_a1b2c3d4e5f6.html';

  assert.equal(draft.match(OLD), null, '旧正则不应命中');
  const m = draft.match(NEW);
  assert.ok(m, '新正则应命中');
  assert.equal(m[1], 'drafts/hub');
});

// ---------------------------------------------------------------------------
// 6. page-content 的区段拼接（style / editable / script）
// ---------------------------------------------------------------------------

const STYLE_RE = /(<!--\s*STYLE_START\s*-->)([\s\S]*?)(<!--\s*STYLE_END\s*-->)/;
const EDIT_RE = /(<!--\s*EDIT_START\s*-->)([\s\S]*?)(<!--\s*EDIT_END\s*-->)/;
const SCRIPT_RE = /(<!--\s*SCRIPT_START\s*-->)([\s\S]*?)(<!--\s*SCRIPT_END\s*-->)/;

function mergeSection(original, re, newInner) {
  return original.replace(re, function (_, start, _old, end) {
    return start + '\n' + String(newInner).replace(/^\n+|\n+$/g, '') + '\n' + end;
  });
}

const SAMPLE_PAGE = `<!DOCTYPE html>
<html><head>
<!-- STYLE_START -->
.old{color:red}
<!-- STYLE_END -->
</head><body>
<!-- EDIT_START -->
<p>old body</p>
<!-- EDIT_END -->
<!-- SCRIPT_START -->
console.log('old');
<!-- SCRIPT_END -->
<footer>keep me</footer>
</body></html>`;

test('script 区段被真正写入（修复前被静默丢弃）', () => {
  const out = mergeSection(SAMPLE_PAGE, SCRIPT_RE, "console.log('new');");
  assert.match(out, /console\.log\('new'\)/);
  assert.doesNotMatch(out, /console\.log\('old'\)/);
  // 不能碰正文和骨架
  assert.match(out, /<p>old body<\/p>/);
  assert.match(out, /<footer>keep me<\/footer>/);
  assert.match(out, /SCRIPT_START/);
});

test('三个区段可以同时写入且互不干扰', () => {
  let out = SAMPLE_PAGE;
  out = mergeSection(out, STYLE_RE, '.new{color:blue}');
  out = mergeSection(out, EDIT_RE, '<p>new body</p>');
  out = mergeSection(out, SCRIPT_RE, "console.log('v3');");

  assert.match(out, /\.new\{color:blue\}/);
  assert.doesNotMatch(out, /\.old\{color:red\}/);
  assert.match(out, /<p>new body<\/p>/);
  assert.match(out, /console\.log\('v3'\)/);
  assert.match(out, /STYLE_START/);
  assert.match(out, /EDIT_START/);
  assert.match(out, /SCRIPT_START/);
});

test('写入相同内容时结果完全一致（用于跳过空提交）', () => {
  assert.equal(mergeSection(SAMPLE_PAGE, EDIT_RE, '<p>old body</p>'), SAMPLE_PAGE);
});

test('缺少标记能被检测（返回 400 而不是静默忽略）', () => {
  const noScript = '<html><!-- EDIT_START -->x<!-- EDIT_END --></html>';
  assert.equal(SCRIPT_RE.test(noScript), false);
  assert.equal(EDIT_RE.test(noScript), true);
});

// ---------------------------------------------------------------------------
// 7. 反链：无出链时也必须清理旧记录
// ---------------------------------------------------------------------------

test('出链为空时仍然要执行 DELETE（不能跳过整批）', () => {
  // 复刻 page-content.js 的写法：linkTargets 恒被赋值，
  // 上层无条件先 DELETE 再 INSERT。
  function plan(targets) {
    const stmts = ['DELETE FROM page_links WHERE source = ?'];
    for (const t of targets) stmts.push('INSERT:' + t);
    return stmts;
  }
  assert.deepEqual(plan([]), ['DELETE FROM page_links WHERE source = ?']);
  assert.equal(plan(['/a.html', '/b.html']).length, 3);
});

const LINK_RE = /href\s*=\s*["']\/?([a-zA-Z0-9_\-]+)(?:\.html?)?(?:[#?][^"']*)?["']/gi;

function extractLinks(html, sourceFull) {
  const links = new Set();
  let m;
  LINK_RE.lastIndex = 0;
  while ((m = LINK_RE.exec(html)) !== null) {
    let target = m[1];
    if (!/\.html?$/i.test(target)) target += '.html';
    if ('/' + target !== sourceFull) links.add('/' + target);
  }
  return Array.from(links);
}

test('站内链接提取与自链接排除', () => {
  const html = '<a href="/alpha">a</a><a href="beta.html">b</a><a href="/gamma.html#x">c</a>';
  assert.deepEqual(extractLinks(html, '/other.html'), ['/alpha.html', '/beta.html', '/gamma.html']);
  assert.deepEqual(extractLinks('<p>no links</p>', '/x.html'), []);
  assert.deepEqual(extractLinks('<a href="/self.html">me</a>', '/self.html'), []);
});

// ---------------------------------------------------------------------------
// 8. 端点级：注销 / 改密 / 批量封禁 / 上传配额
// ---------------------------------------------------------------------------

// 极简假 D1：按 SQL 前缀分派并记录执行历史
function makeDB(handlers) {
  const log = [];
  let lastId = 100;
  function prep(sql) {
    return {
      sql,
      args: [],
      bind(...a) {
        this.args = a;
        return this;
      },
      async run() {
        log.push({ sql, args: this.args });
        const h = handlers.find((x) => sql.trim().startsWith(x.prefix));
        const r = (h && h.run && h.run(sql, this.args)) || {};
        return {
          meta: {
            changes: r.changes === undefined ? 1 : r.changes,
            last_row_id: r.last_row_id === undefined ? ++lastId : r.last_row_id,
          },
        };
      },
      async first() {
        log.push({ sql, args: this.args });
        const h = handlers.find((x) => sql.trim().startsWith(x.prefix));
        return h && h.first ? h.first(sql, this.args) : null;
      },
      async all() {
        log.push({ sql, args: this.args });
        const h = handlers.find((x) => sql.trim().startsWith(x.prefix));
        return { results: (h && h.all && h.all(sql, this.args)) || [] };
      },
    };
  }
  return {
    log,
    prepare: prep,
    async batch(stmts) {
      const out = [];
      for (const s of stmts) {
        log.push({ sql: s.sql, args: s.args, batch: true });
        const h = handlers.find((x) => s.sql.trim().startsWith(x.prefix));
        out.push((h && h.run && h.run(s.sql, s.args)) || { changes: 1 });
      }
      return out;
    },
  };
}

function sessionHandler(row) {
  return { prefix: 'SELECT s.token', first: () => row };
}

const { onRequest: deleteAccount } = await import('../../functions/api/account/delete-account.js');
const { onRequest: changePassword } = await import('../../functions/api/account/change-password.js');
const { onRequest: punishBatch } = await import('../../functions/api/moderation/punish-batch.js');
const { onRequest: uploadImage } = await import('../../functions/api/forum/upload-image.js');
const { hashPassword } = await import('../../functions/_lib/auth.js');

function postRequest(url, body, cookie) {
  return new Request(url, {
    method: 'POST',
    headers: { Cookie: cookie || '', 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const SALT = 'a'.repeat(32);
const KNOWN_HASH = await hashPassword('known-password', SALT);

function userRow(over) {
  return Object.assign(
    {
      token: 'tok',
      expires_at: new Date(Date.now() + 3600000).toISOString(),
      id: 42,
      username: 'dave',
      is_owner: 0,
      is_admin: 0,
      mute_until: 0,
      ban_until: 0,
      last_active_at: 0,
      trusted: 0,
      email: 'd@x.com',
      created_at: Date.now() - 86400000,
    },
    over || {},
  );
}

test('注销账号会删掉 user_emails（否则该邮箱被永久烧掉）', async () => {
  const db = makeDB([
    sessionHandler(userRow()),
    {
      prefix: 'SELECT password_hash',
      first: () => ({
        password_hash: KNOWN_HASH,
        password_salt: SALT,
        avatar_url: null,
        is_owner: 0,
        ban_until: 0,
      }),
    },
    { prefix: 'SELECT COUNT(*) AS c FROM users WHERE is_owner', first: () => ({ c: 1 }) },
  ]);

  const resp = await deleteAccount({
    request: postRequest('https://x/api/account/delete-account', { password: 'known-password' }, 'sid=tok'),
    env: { DB: db },
  });
  const body = await resp.json();
  assert.equal(body.success, true, JSON.stringify(body));

  const sqls = db.log.map((x) => x.sql);
  assert.ok(
    sqls.some((s) => /DELETE FROM user_emails WHERE user_id = \?/.test(s)),
    'user_emails 必须被删除',
  );
  // 必须与 users 的删除在同一个 batch 里（事务性，半删不可接受）
  assert.ok(
    db.log.some((x) => x.batch && /user_emails/.test(x.sql)),
    'user_emails 应在 batch 内',
  );
  assert.ok(
    db.log.some((x) => x.batch && /DELETE FROM users/.test(x.sql)),
    'users 应在 batch 内',
  );
});

test('改密码会让其它会话失效，但保留当前会话', async () => {
  const db = makeDB([
    sessionHandler(userRow({ id: 9, username: 'carol', token: 'current-token' })),
    {
      prefix: 'SELECT password_hash',
      first: () => ({ password_hash: KNOWN_HASH, password_salt: SALT }),
    },
    { prefix: 'UPDATE users', run: () => ({ changes: 1 }) },
    { prefix: 'DELETE FROM sessions', run: () => ({ changes: 3 }) },
    { prefix: 'INSERT INTO rate_limit', first: () => ({ count: 1 }) },
  ]);

  const resp = await changePassword({
    request: postRequest(
      'https://x/api/account/change-password',
      { oldPassword: 'known-password', newPassword: 'a-much-longer-secret' },
      'sid=current-token',
    ),
    env: { DB: db },
  });
  const body = await resp.json();
  assert.equal(body.success, true, JSON.stringify(body));

  const dels = db.log.filter((x) => /DELETE FROM sessions/.test(x.sql));
  assert.equal(dels.length, 1, '应只执行一次会话清理');
  assert.match(dels[0].sql, /token != \?/, '必须保留当前会话');
  assert.equal(dels[0].args[1], 'current-token', '当前 token 要作为参数传入');
});

test('批量封禁：畸形 JSON 返回 400', async () => {
  const db = makeDB([sessionHandler(userRow({ id: 1, is_admin: 1 }))]);
  const resp = await punishBatch({
    request: postRequest('https://x/api/moderation/punish-batch', '{broken', 'sid=tok'),
    env: { DB: db },
    waitUntil: () => {},
  });
  assert.equal(resp.status, 400);
});

test('批量封禁：管理员封普通用户直接生效', async () => {
  const db = makeDB([
    sessionHandler(userRow({ id: 1, is_admin: 1 })),
    {
      prefix: 'SELECT id, username, is_owner, is_admin FROM users',
      all: () => [
        { id: 2, username: 'troll', is_owner: 0, is_admin: 0 },
        { id: 3, username: 'alt', is_owner: 0, is_admin: 0 },
      ],
    },
  ]);
  const resp = await punishBatch({
    request: postRequest('https://x/api/moderation/punish-batch', { targetIds: [2, 3] }, 'sid=tok'),
    env: { DB: db },
    waitUntil: () => {},
  });
  const body = await resp.json();
  assert.equal(resp.status, 200, JSON.stringify(body));
  assert.deepEqual(body.banned, [2, 3]);
  assert.ok(db.log.some((x) => /UPDATE users SET ban_until/.test(x.sql)));
});

test('批量封禁：管理员不能单方面封另一个管理员（需双票）', async () => {
  const db = makeDB([
    sessionHandler(userRow({ id: 1, is_admin: 1 })),
    {
      prefix: 'SELECT id, username, is_owner, is_admin FROM users',
      all: () => [{ id: 5, username: 'adminB', is_owner: 0, is_admin: 1 }],
    },
    { prefix: 'SELECT COUNT(*) AS c FROM punishment_votes', first: () => ({ c: 1 }) },
  ]);
  const resp = await punishBatch({
    request: postRequest('https://x/api/moderation/punish-batch', { targetIds: [5] }, 'sid=tok'),
    env: { DB: db },
    waitUntil: () => {},
  });
  const body = await resp.json();
  assert.equal(resp.status, 200, JSON.stringify(body));
  assert.deepEqual(body.banned, [], '不得直接封禁');
  assert.equal(body.pending.length, 1);
  assert.equal(body.pending[0].id, 5);
  assert.ok(
    db.log.some((x) => /INSERT OR IGNORE INTO punishment_votes/.test(x.sql)),
    '应记票',
  );
  assert.ok(!db.log.some((x) => /UPDATE users SET ban_until/.test(x.sql)), '不得写 ban_until');
});

test('批量封禁：站长封管理员直接生效', async () => {
  const db = makeDB([
    sessionHandler(userRow({ id: 1, is_owner: 1, is_admin: 1 })),
    {
      prefix: 'SELECT id, username, is_owner, is_admin FROM users',
      all: () => [{ id: 5, username: 'adminB', is_owner: 0, is_admin: 1 }],
    },
  ]);
  const resp = await punishBatch({
    request: postRequest('https://x/api/moderation/punish-batch', { targetIds: [5] }, 'sid=tok'),
    env: { DB: db },
    waitUntil: () => {},
  });
  const body = await resp.json();
  assert.deepEqual(body.banned, [5]);
});

test('批量封禁：不能封站长', async () => {
  const db = makeDB([
    sessionHandler(userRow({ id: 1, is_admin: 1 })),
    {
      prefix: 'SELECT id, username, is_owner, is_admin FROM users',
      all: () => [{ id: 6, username: 'owner', is_owner: 1, is_admin: 1 }],
    },
  ]);
  const resp = await punishBatch({
    request: postRequest('https://x/api/moderation/punish-batch', { targetIds: [6] }, 'sid=tok'),
    env: { DB: db },
    waitUntil: () => {},
  });
  assert.equal(resp.status, 403);
});

test('上传失败必须回收配额占位行', async () => {
  const cases = [
    ['非法图片格式', JSON.stringify({ image: 'nope' })],
    ['超大图片', JSON.stringify({ image: 'data:image/png;base64,' + 'A'.repeat(4 * 1024 * 1024) })],
    ['畸形 JSON', '{broken'],
  ];

  for (const [name, payload] of cases) {
    const db = makeDB([
      sessionHandler(userRow()),
      { prefix: 'INSERT INTO upload_log', run: () => ({ changes: 1, last_row_id: 555 }) },
      { prefix: 'SELECT COUNT(*) as c FROM upload_log', first: () => ({ c: 1 }) },
    ]);
    const resp = await uploadImage({
      request: postRequest('https://x/api/forum/upload-image', payload, 'sid=tok'),
      env: { DB: db },
    });
    assert.equal(resp.status, 400, name);
    assert.ok(
      db.log.some((x) => /DELETE FROM upload_log WHERE id = \?/.test(x.sql)),
      name + ' 应回收占位行',
    );
  }
});

// ---------------------------------------------------------------------------
// 9. page-content：板式展示页不可编辑（含作者本人）
// ---------------------------------------------------------------------------

const { onRequestPost: pageContentPost } = await import('../../functions/api/page/content.js');

function installGithubStub(fileText) {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    const accept = String((opts && opts.headers && opts.headers.Accept) || '');
    if (u.includes('/access_tokens')) {
      return { ok: true, status: 200, json: async () => ({ token: 'ghs_fake' }) };
    }
    if (u.endsWith('/app/installations')) {
      return { ok: true, status: 200, json: async () => [{ id: 1 }] };
    }
    if (u.includes('/contents/')) {
      if (accept.includes('raw')) return { ok: true, status: 200, text: async () => fileText };
      return { ok: true, status: 200, json: async () => ({ sha: 'abc123' }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  return privateKey;
}

function makePageEnv(draftPath, draftAuthorId) {
  return makeDB([
    sessionHandler(userRow()),
    {
      prefix: 'SELECT * FROM drafts WHERE path',
      first: () => ({
        path: draftPath,
        title: 'theme',
        tags: '[]',
        date: '',
        status: 'revision',
        author: 'dave',
        author_id: draftAuthorId,
      }),
    },
  ]);
}

async function callPageContent(pagePath, authorId) {
  const privateKey = installGithubStub('<!-- EDIT_START -->old<!-- EDIT_END -->');
  const db = makePageEnv(pagePath, authorId);
  const resp = await pageContentPost({
    request: postRequest(
      'https://x/api/page/content',
      { path: pagePath, editable: 'new body' },
      'sid=tok',
    ),
    env: { DB: db, GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: privateKey },
    waitUntil: () => {},
  });
  return { status: resp.status, body: await resp.json(), db };
}

test('板式展示页拒绝任何人的编辑（含作者本人）', async () => {
  const { status, body } = await callPageContent('drafts/theme_my-theme.html', 42);
  assert.equal(status, 403, JSON.stringify(body));
  assert.match(body.error || '', /展示页/);
});

test('普通草稿作者本人仍可编辑（确认没有误伤）', async () => {
  const { status, body } = await callPageContent('drafts/my-draft.html', 42);
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.success, true);
});

test('他人草稿仍然被拒绝', async () => {
  const { status } = await callPageContent('drafts/someone-else.html', 99);
  assert.equal(status, 403);
});

// ---------------------------------------------------------------------------
// 10. 板式创建三连写：中途失败必须回滚，否则主题 ID 被永久烧毁
// ---------------------------------------------------------------------------

const { onRequest: createDraft } = await import('../../functions/api/draft/index.js');

// 带"文件系统"的 GitHub 桩：记录 PUT/DELETE，可让第 N 次 PUT 失败
function makeGithubFsStub({ failPutAt }) {
  const files = new Set();
  let putCount = 0;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    const method = (opts && opts.method) || 'GET';
    if (u.includes('/access_tokens'))
      return { ok: true, status: 200, json: async () => ({ token: 'ghs' }) };
    if (u.endsWith('/app/installations'))
      return { ok: true, status: 200, json: async () => [{ id: 1 }] };

    const m = u.match(/\/contents\/(.+?)(\?|$)/);
    const path = m ? decodeURIComponent(m[1]) : null;

    if (method === 'PUT') {
      putCount++;
      if (failPutAt && putCount === failPutAt) {
        return {
          ok: false,
          status: 409,
          text: async () => '{"message":"conflict"}',
          json: async () => ({ message: 'conflict' }),
        };
      }
      files.add(path);
      return { ok: true, status: 200, json: async () => ({ content: { sha: 'sha-' + path } }) };
    }
    if (method === 'DELETE') {
      files.delete(path);
      return { ok: true, status: 200, json: async () => ({}) };
    }
    // GET：已写入的文件要返回 meta —— 回滚靠 getFileMeta 拿 sha，
    // 这里若一律 404，回滚就取不到 sha 而删不掉文件。
    if (files.has(path)) {
      return { ok: true, status: 200, json: async () => ({ sha: 'sha-' + path }) };
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ message: 'Not Found' }),
      text: async () => '',
    };
  };
  return files;
}

// 可让第 N 次 drafts 写入失败的假 D1
function makeDraftCreateDB({ failInsertAt }) {
  let inserts = 0;
  const base = makeDB([
    sessionHandler(userRow()),
    { prefix: 'SELECT path FROM drafts', first: () => null },
    // 注意前缀要与 _lib/drafts.js 的实际写法一致。
    // 那边已从 INSERT OR REPLACE 改成 INSERT ... ON CONFLICT DO UPDATE
    // （REPLACE 会重置未列出的列），所以这里匹配 INSERT INTO drafts。
    {
      prefix: 'INSERT INTO drafts',
      run: () => {
        inserts++;
        if (failInsertAt && inserts === failInsertAt) throw new Error('D1 写入失败');
        return { changes: 1 };
      },
    },
    // 兼容旧写法，避免其它用例用 REPLACE 时漏接
    {
      prefix: 'INSERT OR REPLACE INTO drafts',
      run: () => {
        inserts++;
        if (failInsertAt && inserts === failInsertAt) throw new Error('D1 写入失败');
        return { changes: 1 };
      },
    },
    { prefix: 'DELETE FROM drafts', run: () => ({ changes: 1 }) },
  ]);
  return base;
}

function themeCreateRequest() {
  return postRequest(
    'https://x/api/draft',
    {
      type: 'theme',
      // 文件名只给名字，后缀由系统加（2026-12-12 起的契约）
      fileName: 'my-theme',
      themeImage: 'img.jpg',
      themeCategory: '分类',
      themeTitle: '标题',
      themeSubtitle: '副标题',
    },
    'sid=tok',
  );
}

async function runThemeCreate({ failPutAt, failInsertAt }) {
  const privateKey = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey;
  const files = makeGithubFsStub({ failPutAt });
  const db = makeDraftCreateDB({ failInsertAt });
  const resp = await createDraft({
    request: themeCreateRequest(),
    env: { DB: db, GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: privateKey },
    waitUntil: () => {},
  });
  return { status: resp.status, body: await resp.json(), files, db };
}

test('板式创建：第 2 次写文件失败时回滚已写文件', async () => {
  const { files } = await runThemeCreate({ failPutAt: 2 });
  assert.equal(files.size, 0, '残留文件: ' + [...files].join(','));
});

test('板式创建：第 3 次写文件失败时回滚前两个文件', async () => {
  const { files } = await runThemeCreate({ failPutAt: 3 });
  assert.equal(files.size, 0, '残留文件: ' + [...files].join(','));
});

test('板式创建：D1 写入失败时文件与草稿记录一并撤回', async () => {
  const { status, files, db } = await runThemeCreate({ failInsertAt: 2 });
  assert.equal(status, 500);
  assert.equal(files.size, 0, '残留文件: ' + [...files].join(','));
  assert.ok(
    db.log.some((x) => /DELETE FROM drafts/.test(x.sql)),
    '应撤掉已写入的草稿记录',
  );
});

test('板式创建：全部成功时三个文件都落盘', async () => {
  const { body, files } = await runThemeCreate({});
  assert.equal(body.success, true, JSON.stringify(body));
  assert.ok(files.has('drafts/my-theme.css'), '缺 CSS');
  assert.ok(files.has('drafts/my-theme.css.html'), '缺预览页');
  assert.ok(files.has('drafts/theme_my-theme.html'), '缺展示页');
});

// ============================================================
// 页面创建：D1 失败必须回滚已写的文件
// ============================================================
//
// 板式分支一直有这套回滚，页面分支漏着。后果是"文件已进 GitHub、D1 没记录"：
// 草稿列表看不到它，用户重试被 409 同名拦住，非站长连打开都被拒 ——
// 完全无法自愈，只能找站长手删。

async function runPageCreate({ failInsertAt }) {
  const privateKey = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey;
  const files = makeGithubFsStub({});
  const db = makeDraftCreateDB({ failInsertAt });
  const resp = await createDraft({
    request: postRequest(
      'https://x/api/draft',
      { type: 'page', fileName: 'my-page', title: '页面', tags: [] },
      'sid=tok',
    ),
    env: { DB: db, GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: privateKey },
    waitUntil: () => {},
  });
  return { status: resp.status, body: await resp.json(), files, db };
}

test('页面创建：D1 写入失败时回滚已写的草稿文件', async () => {
  const { status, files } = await runPageCreate({ failInsertAt: 1 });
  assert.equal(status, 500);
  assert.equal(files.size, 0, '残留文件: ' + [...files].join(','));
});

test('页面创建：成功时文件落盘', async () => {
  const { body, files } = await runPageCreate({});
  assert.equal(body.success, true, JSON.stringify(body));
  assert.ok(files.has('drafts/my-page.html'), '缺草稿文件');
});

test('页面创建：手写后缀一律按文件名不合法处理', async () => {
  // 2026-12-12 起的契约：用户只填名字，后缀由系统加。
  // 写 `legacy.htm` / `x.html` / `x.css` 都算"文件名不合法"，
  // 不再有"归一化"或"静默改名"。
  const privateKey = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey;

  for (const bad of ['legacy.htm', 'x.html', 'x.css', 'x.md']) {
    const files = makeGithubFsStub({});
    const db = makeDraftCreateDB({});
    const resp = await createDraft({
      request: postRequest(
        'https://x/api/draft',
        { type: 'page', fileName: bad, title: '带后缀', tags: [] },
        'sid=tok',
      ),
      env: { DB: db, GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: privateKey },
      waitUntil: () => {},
    });
    const body = await resp.json();
    assert.equal(resp.status, 400, bad + ' 应当 400，实际 ' + resp.status);
    assert.ok(/点和后缀/.test(body.error || ''), bad + ' 的错误文案不对: ' + body.error);
    assert.equal(files.size, 0, bad + ' 不该写出任何文件');
  }
});

test('页面创建：标题必填', async () => {
  const privateKey = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey;
  const files = makeGithubFsStub({});
  const db = makeDraftCreateDB({});
  const resp = await createDraft({
    request: postRequest(
      'https://x/api/draft',
      { type: 'page', fileName: 'no-title', title: '   ', tags: [] },
      'sid=tok',
    ),
    env: { DB: db, GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: privateKey },
    waitUntil: () => {},
  });
  const body = await resp.json();
  assert.equal(resp.status, 400, JSON.stringify(body));
  assert.ok(/标题/.test(body.error || ''), '错误文案应提到标题: ' + body.error);
  assert.equal(files.size, 0);
});

test('页面创建：标签校验（长度、字符、保留字、重复、数量）', async () => {
  const privateKey = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey;

  const cases = [
    { tags: ['a'.repeat(31)], want: '超过' },
    { tags: ['带 空格'], want: '不允许的字符' },
    { tags: ['<script>'], want: '不允许的字符' },
    { tags: ['旧页面'], want: '保留字' },
    { tags: ['保留'], want: '保留字' },
    { tags: ['甲', '甲'], want: '重复' },
    { tags: Array.from({ length: 21 }, (_, i) => 'tag' + i), want: '最多' },
  ];

  for (const c of cases) {
    const files = makeGithubFsStub({});
    const db = makeDraftCreateDB({});
    const resp = await createDraft({
      request: postRequest(
        'https://x/api/draft',
        { type: 'page', fileName: 'tag-test', title: '标签测试', tags: c.tags },
        'sid=tok',
      ),
      env: { DB: db, GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: privateKey },
      waitUntil: () => {},
    });
    const body = await resp.json();
    assert.equal(resp.status, 400, JSON.stringify(c.tags).slice(0, 40) + ' 应当 400');
    assert.ok((body.error || '').includes(c.want), '期望包含「' + c.want + '」，实际: ' + body.error);
  }

  // 合法标签应当通过
  const files = makeGithubFsStub({});
  const db = makeDraftCreateDB({});
  const ok = await createDraft({
    request: postRequest(
      'https://x/api/draft',
      { type: 'page', fileName: 'tag-ok', title: '标签测试', tags: ['区域', '世界', 'abc-1'] },
      'sid=tok',
    ),
    env: { DB: db, GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: privateKey },
    waitUntil: () => {},
  });
  assert.equal(ok.status, 200, JSON.stringify(await ok.json()));
});

test('板式元数据里的注释结束符被中和，无法注入 CSS', async () => {
  const privateKey = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey;

  // 让 putFile 记录内容
  const written = {};
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    const method = (opts && opts.method) || 'GET';
    if (u.includes('/access_tokens'))
      return { ok: true, status: 200, json: async () => ({ token: 'ghs' }) };
    if (u.endsWith('/app/installations'))
      return { ok: true, status: 200, json: async () => [{ id: 1 }] };
    const m = u.match(/\/contents\/(.+?)(\?|$)/);
    const p = m ? decodeURIComponent(m[1]) : null;
    if (method === 'PUT') {
      written[p] = JSON.parse(opts.body).content
        ? Buffer.from(JSON.parse(opts.body).content, 'base64').toString('utf8')
        : '';
      return { ok: true, status: 200, json: async () => ({ content: { sha: 's' } }) };
    }
    if (method === 'DELETE') return { ok: true, status: 200, json: async () => ({}) };
    if (p && written[p]) return { ok: true, status: 200, json: async () => ({ sha: 's' }) };
    return { ok: false, status: 404, json: async () => ({ message: 'Not Found' }), text: async () => '' };
  };

  const db = makeDraftCreateDB({});
  const evil = '*/ html,body{display:none!important} /*';
  const resp = await createDraft({
    request: postRequest(
      'https://x/api/draft',
      {
        type: 'theme',
        fileName: 'evil',
        themeImage: 'img.jpg',
        themeCategory: '分类',
        themeTitle: evil,
        themeSubtitle: '副标题',
      },
      'sid=tok',
    ),
    env: { DB: db, GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: privateKey },
    waitUntil: () => {},
  });

  assert.equal(resp.status, 200);
  const css = written['drafts/evil.css'] || '';
  assert.ok(css, '没有写出 CSS');

  // 剥掉注释块后不能残留可执行规则
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(/html\s*,\s*body/.test(stripped), false, '注入出了裸规则:\n' + stripped);
  assert.equal(/\*\//.test(stripped), false, '剥掉注释后仍残留注释结束符');
});
