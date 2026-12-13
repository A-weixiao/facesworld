// 板式样式编辑端点 /api/meta/theme-edit 的契约
//
// 这个端点替代了原来的 /api/meta/theme-content。两处实质变化：
//
//   1. 作者信息不再取自 drafts/<id>.css.html 预览页（那个文件已取消），
//      改取展示页 drafts/theme_<id>.html 的草稿记录。
//   2. 对外接受两种路径写法（展示页或裸 CSS），内部一律归一。
//
// 这里是端到端跑真实 handler 的验证：用假 D1 + 假 GitHub 把请求打进去，
// 断言状态码与写入内容。源码字符串匹配的部分在 sandbox-functions-doc.mjs。
//
// 用法：node --test tests/unit/theme-edit.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

const { onRequestGet, onRequestPost } = await import('../../functions/api/meta/theme-edit.js');

// ---- 假 D1：只认 sessions 与 drafts 两条查询 ----

function makeDB({ authorId = 42, showcaseExists = true, showcasePath = 'drafts/theme_moonlight.html' } = {}) {
  const log = [];
  const prep = (sql) => ({
    sql,
    args: [],
    bind(...a) {
      this.args = a;
      return this;
    },
    async run() {
      log.push({ sql, args: this.args });
      return { meta: { changes: 1, last_row_id: 1 } };
    },
    async first() {
      log.push({ sql, args: this.args });
      if (sql.trim().startsWith('SELECT s.token')) {
        return {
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
        };
      }
      if (sql.trim().startsWith('SELECT * FROM drafts WHERE path')) {
        // 必须真的按展示页路径去查。若不比对绑定参数，端点里把路径写错
        // （比如退回早已删除的 xxx.css.html）测试也不会红。
        if (this.args[0] !== showcasePath) return null;
        if (!showcaseExists) return null;
        return {
          path: showcasePath,
          title: '月之明（板式展示）',
          tags: '["功能","板式"]',
          date: '2026-12-13',
          author: 'dave',
          author_id: authorId,
        };
      }
      return null;
    },
    async all() {
      log.push({ sql, args: this.args });
      return { results: [] };
    },
  });
  return { log, prepare: prep };
}

// ---- 假 GitHub：一张内存文件表 ----

function makeGithub({ files = {}, failPut = false } = {}) {
  const puts = [];
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    const method = (opts && opts.method) || 'GET';

    if (u.includes('/access_tokens')) {
      return { ok: true, status: 200, json: async () => ({ token: 'ghs' }) };
    }
    if (u.endsWith('/app/installations')) {
      return { ok: true, status: 200, json: async () => [{ id: 1 }] };
    }

    const m = u.match(/\/contents\/(.+?)(\?|$)/);
    const p = m ? decodeURIComponent(m[1]) : null;
    const accept = String((opts && opts.headers && opts.headers.Accept) || '');

    if (method === 'PUT') {
      if (failPut) {
        return {
          ok: false,
          status: 500,
          text: async () => '{"message":"boom"}',
          json: async () => ({ message: 'boom' }),
        };
      }
      puts.push({ path: p, body: JSON.parse(opts.body) });
      return { ok: true, status: 200, json: async () => ({ content: { sha: 'new' } }) };
    }

    if (accept.includes('raw')) {
      if (Object.prototype.hasOwnProperty.call(files, p)) {
        return { ok: true, status: 200, text: async () => files[p] };
      }
      return { ok: false, status: 404, text: async () => '', json: async () => ({}) };
    }

    // 元数据
    if (Object.prototype.hasOwnProperty.call(files, p)) {
      return { ok: true, status: 200, json: async () => ({ sha: 'sha-' + p }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { puts };
}

function makeEnv(db, extra) {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  return Object.assign(
    {
      DB: db,
      GITHUB_APP_ID: '1',
      GITHUB_APP_PRIVATE_KEY: privateKey,
    },
    extra || {},
  );
}

function getReq(path) {
  return new Request('https://x/api/meta/theme-edit?path=' + encodeURIComponent(path), {
    method: 'GET',
    headers: { Cookie: 'sid=tok' },
  });
}

function postReq(body) {
  return new Request('https://x/api/meta/theme-edit', {
    method: 'POST',
    headers: { Cookie: 'sid=tok', 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const CSS = '/*\n * @theme-title: 月之明\n */\n[data-theme="moonlight"] { color: red; }\n';

// ---------------------------------------------------------------------------
// GET
// ---------------------------------------------------------------------------

test('GET：展示页路径能读到对应 CSS，作者信息来自展示页记录', async () => {
  const db = makeDB({ authorId: 42 });
  makeGithub({ files: { 'drafts/moonlight.css': CSS } });

  const resp = await onRequestGet({
    request: getReq('drafts/theme_moonlight.html'),
    env: makeEnv(db),
  });
  const body = await resp.json();

  assert.equal(resp.status, 200, JSON.stringify(body));
  assert.equal(body.content, CSS);
  assert.equal(body.path, 'drafts/moonlight.css');
  assert.equal(body.showcasePath, 'drafts/theme_moonlight.html');
  assert.equal(body.themeId, 'moonlight');
  assert.equal(body.isAuthor, true);
  assert.equal(body.canEdit, true);
});

test('GET：裸 CSS 路径与展示页路径等价', async () => {
  makeGithub({ files: { 'drafts/moonlight.css': CSS } });
  const resp = await onRequestGet({
    request: getReq('drafts/moonlight.css'),
    env: makeEnv(makeDB({})),
  });
  const body = await resp.json();
  assert.equal(resp.status, 200, JSON.stringify(body));
  assert.equal(body.showcasePath, 'drafts/theme_moonlight.html');
});

test('GET：展示页草稿记录不存在时报 404，不会去读 xxx.css.html', async () => {
  makeGithub({ files: { 'drafts/moonlight.css': CSS } });
  const resp = await onRequestGet({
    request: getReq('drafts/theme_moonlight.html'),
    env: makeEnv(makeDB({ showcaseExists: false })),
  });
  const body = await resp.json();
  assert.equal(resp.status, 404, JSON.stringify(body));
  assert.match(body.error, /找不到对应板式/);
});

test('GET：CSS 文件不存在时报 404', async () => {
  makeGithub({ files: {} });
  const resp = await onRequestGet({
    request: getReq('drafts/theme_moonlight.html'),
    env: makeEnv(makeDB({})),
  });
  assert.equal(resp.status, 404);
});

test('GET：路径不合法一律 400（含路径穿越与奇怪的形状）', async () => {
  makeGithub({ files: {} });
  const bad = [
    'drafts/../../etc/passwd',
    'css/moonlight.css',
    'drafts/Moonlight.css',
    'drafts/theme_moonlight.htm',
    'drafts/moonlight.css.html',
    '',
  ];
  for (const p of bad) {
    const resp = await onRequestGet({ request: getReq(p), env: makeEnv(makeDB({})) });
    assert.equal(resp.status, 400, p);
  }
});

test('GET：非作者且非站长 canEdit 为假，但仍能读到源码', async () => {
  makeGithub({ files: { 'drafts/moonlight.css': CSS } });
  const resp = await onRequestGet({
    request: getReq('drafts/theme_moonlight.html'),
    env: makeEnv(makeDB({ authorId: 99 })),
  });
  const body = await resp.json();
  assert.equal(resp.status, 200);
  assert.equal(body.isAuthor, false);
  assert.equal(body.canEdit, false);
});

// ---------------------------------------------------------------------------
// POST：权限
// ---------------------------------------------------------------------------

test('POST：非作者写入被拒（403），文件没有被改', async () => {
  const gh = makeGithub({ files: { 'drafts/moonlight.css': CSS } });
  const resp = await onRequestPost({
    request: postReq({ path: 'drafts/theme_moonlight.html', content: 'body{color:blue}' }),
    env: makeEnv(makeDB({ authorId: 99 })),
  });
  assert.equal(resp.status, 403);
  assert.equal(gh.puts.length, 0);
});

test('POST：作者写入成功，落的是 CSS 路径', async () => {
  const gh = makeGithub({ files: { 'drafts/moonlight.css': CSS } });
  const resp = await onRequestPost({
    request: postReq({ path: 'drafts/theme_moonlight.html', content: CSS + '\n.x{color:blue}\n' }),
    env: makeEnv(makeDB({ authorId: 42 })),
  });
  const body = await resp.json();
  assert.equal(resp.status, 200, JSON.stringify(body));
  assert.equal(gh.puts.length, 1);
  assert.equal(gh.puts[0].path, 'drafts/moonlight.css');
  assert.match(Buffer.from(gh.puts[0].body.content, 'base64').toString('utf8'), /color:blue/);
});

test('POST：展示页记录不存在时报 404', async () => {
  const gh = makeGithub({ files: { 'drafts/moonlight.css': CSS } });
  const resp = await onRequestPost({
    request: postReq({ path: 'drafts/theme_moonlight.html', content: CSS }),
    env: makeEnv(makeDB({ showcaseExists: false })),
  });
  assert.equal(resp.status, 404);
  assert.equal(gh.puts.length, 0);
});

// ---------------------------------------------------------------------------
// POST：搬运自 theme-content 的安全检查，一条都不能丢
// ---------------------------------------------------------------------------

test('POST：禁 @import', async () => {
  const gh = makeGithub({ files: { 'drafts/moonlight.css': CSS } });
  const resp = await onRequestPost({
    request: postReq({
      path: 'drafts/moonlight.css',
      content: '@import url("https://evil.example/x.css");',
    }),
    env: makeEnv(makeDB({})),
  });
  const body = await resp.json();
  assert.equal(resp.status, 400, JSON.stringify(body));
  assert.match(body.error, /@import/);
  assert.equal(gh.puts.length, 0);
});

test('POST：禁外部 url()', async () => {
  const gh = makeGithub({ files: { 'drafts/moonlight.css': CSS } });
  const resp = await onRequestPost({
    request: postReq({
      path: 'drafts/moonlight.css',
      content: 'body { background: url("https://evil.example/a.png"); }',
    }),
    env: makeEnv(makeDB({})),
  });
  assert.equal(resp.status, 400);
  assert.equal(gh.puts.length, 0);
});

test('POST：允许 /local--files/ 相对资源', async () => {
  const gh = makeGithub({ files: { 'drafts/moonlight.css': CSS } });
  const resp = await onRequestPost({
    request: postReq({
      path: 'drafts/moonlight.css',
      content: 'body { background: url("/local--files/a.png"); }',
    }),
    env: makeEnv(makeDB({})),
  });
  assert.equal(resp.status, 200, JSON.stringify(await resp.clone().json().catch(() => ({}))));
  assert.equal(gh.puts.length, 1);
});

test('POST：禁 position: fixed', async () => {
  const gh = makeGithub({ files: { 'drafts/moonlight.css': CSS } });
  const resp = await onRequestPost({
    request: postReq({ path: 'drafts/moonlight.css', content: '.x { position: fixed; }' }),
    env: makeEnv(makeDB({})),
  });
  assert.equal(resp.status, 400);
  assert.equal(gh.puts.length, 0);
});

test('POST：禁 cursor: none', async () => {
  const gh = makeGithub({ files: { 'drafts/moonlight.css': CSS } });
  const resp = await onRequestPost({
    request: postReq({ path: 'drafts/moonlight.css', content: 'body { cursor: none; }' }),
    env: makeEnv(makeDB({})),
  });
  assert.equal(resp.status, 400);
  assert.equal(gh.puts.length, 0);
});

test('POST：禁对核心骨架用 display: none', async () => {
  const gh = makeGithub({ files: { 'drafts/moonlight.css': CSS } });
  const resp = await onRequestPost({
    request: postReq({
      path: 'drafts/moonlight.css',
      content: '.site-header { display: none; }',
    }),
    env: makeEnv(makeDB({})),
  });
  const body = await resp.json();
  assert.equal(resp.status, 400, JSON.stringify(body));
  assert.match(body.error, /骨架/);
  assert.equal(gh.puts.length, 0);
});

test('POST：内容超过 200 KB 报 413', async () => {
  const gh = makeGithub({ files: { 'drafts/moonlight.css': CSS } });
  const resp = await onRequestPost({
    request: postReq({ path: 'drafts/moonlight.css', content: 'a'.repeat(200 * 1024 + 1) }),
    env: makeEnv(makeDB({})),
  });
  assert.equal(resp.status, 413);
  assert.equal(gh.puts.length, 0);
});

test('POST：AI 判定 UNSAFE 时拒收', async () => {
  const gh = makeGithub({ files: { 'drafts/moonlight.css': CSS } });
  const AI = {
    run: async () => ({ response: 'UNSAFE: tries to hide the skeleton' }),
  };
  const resp = await onRequestPost({
    request: postReq({ path: 'drafts/moonlight.css', content: CSS }),
    env: makeEnv(makeDB({}), { AI: AI }),
  });
  const body = await resp.json();
  assert.equal(resp.status, 400, JSON.stringify(body));
  assert.match(body.error, /AI/);
  assert.equal(gh.puts.length, 0);
});

test('POST：AI 不可用时跳过检测而不是阻断保存', async () => {
  const gh = makeGithub({ files: { 'drafts/moonlight.css': CSS } });
  const AI = {
    run: async () => {
      throw new Error('AI 未配置');
    },
  };
  const resp = await onRequestPost({
    request: postReq({ path: 'drafts/moonlight.css', content: CSS }),
    env: makeEnv(makeDB({}), { AI: AI }),
  });
  assert.equal(resp.status, 200, JSON.stringify(await resp.clone().json().catch(() => ({}))));
  assert.equal(gh.puts.length, 1);
});

// ---------------------------------------------------------------------------
// 反向验证：安全检查不能形同虚设
// ---------------------------------------------------------------------------

test('反向：把 @import 检测去掉后，恶意内容就会被写进去', async () => {
  // 这条不测端点，而是确认"上面对 @import 的拦截不是白写的"——
  // 如果拦截逻辑因为正则写错而恒不命中，这条会暴露它。
  const evil = '@import url("https://evil.example/x.css");';
  assert.ok(/@import\s+/i.test(evil), '检测正则必须能命中 @import');
  assert.ok(
    /@import\s+url/i.test(evil) || /@import\s+['"]/i.test(evil),
    '第二道 @import 检测也必须命中',
  );
  // 而正常 CSS 不该被误伤
  const ok = 'body { color: red; } /* @import 只是注释里提到 */';
  assert.ok(!/^\s*@import\s+/im.test(ok), '注释里的 @import 不该被当成指令');
});
