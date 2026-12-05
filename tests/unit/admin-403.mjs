// 端点级权限测试：非管理员调管理端点必须拿到 403
//
// ── 为什么单独写这个 ───────────────────────────────────────
//
// tests/unit-fixes.mjs 验的是**逻辑**（"管理员封管理员需要双票"），
// 它直接调用 handler，传入的是构造好的 user 对象 —— 那证明了票数规则
// 正确，但没证明"一个普通用户根本进不到那段逻辑"。
//
// 这里补的是另一层：走真实的 requireLogin / requireModerator 链路，
// 用"已登录但既不是站长也不是管理员"的身份逐个打端点，断言 403。
//
// 这两层的差别是实打实的：假如下次谁把 requireModerator 改成
// requireLogin，unit-fixes.mjs 依然全绿（它的 handler 直接拿到了
// user.is_owner），只有这一套会红。
//
// 跑法：node tests/admin-403.mjs

import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

let failures = 0;
function check(name, cond, detail) {
  if (!cond) failures++;
  console.log((cond ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

// ============================================================
// 假 D1
// ============================================================

/**
 * 极简假 D1：只回应"根据 session 查用户"这一条查询，其余一律返回空。
 *
 * 之所以只需要这一条：被测的是权限门槛，所有端点都应该在
 * requireModerator 处就返回 403，走不到后面的业务查询。
 * 反过来说 —— 如果某个端点真的往下走了，它会在这里拿到 null 然后
 * 抛错或返回别的状态码，测试就会失败。这正是我们想要的信号。
 */
function makeDB(sessionRow) {
  function prep(sql) {
    return {
      sql,
      args: [],
      bind(...a) {
        this.args = a;
        return this;
      },
      async first() {
        if (/SELECT s\.token/.test(sql)) return sessionRow;
        return null;
      },
      async all() {
        return { results: [] };
      },
      async run() {
        return { meta: { changes: 1, last_row_id: 1 } };
      },
    };
  }
  return { prepare: prep, async batch(stmts) { return stmts.map(() => ({ changes: 1 })); } };
}

/** 已登录的普通用户：不是站长，不是管理员。 */
const PLAIN_SESSION = {
  token: 'plain-user-token',
  expires_at: new Date(Date.now() + 3600_000).toISOString(),
  id: 42,
  username: 'plainuser',
  is_owner: 0,
  is_admin: 0,
  mute_until: 0,
  ban_until: 0,
  last_active_at: 0,
  trusted: 0,
  email: 'p@example.com',
  created_at: Date.now() - 86400_000,
};

function makeEnv(sessionRow) {
  return {
    DB: makeDB(sessionRow),
    EMAIL_KV: { get: async () => null, put: async () => {}, delete: async () => {} },
  };
}

function makeRequest(url, method, body, cookie) {
  const init = {
    method: method || 'GET',
    headers: Object.assign(
      { 'Content-Type': 'application/json' },
      cookie ? { Cookie: cookie } : {},
    ),
  };
  if (body !== undefined) init.body = JSON.stringify(body);
  return new Request(url, init);
}

// ============================================================
// 被测端点清单
// ============================================================
//
// 每个条目：文件、HTTP 方法、请求体、期望状态码。
//
// 全部是"必须管理员/站长"的端点。守卫方式可能是 requireModerator
// 或 requireOwner，两者对普通用户都应回 403。

const ENDPOINTS = [
  // —— 处罚与审核 ——
  { file: 'moderation/punish-batch.js', method: 'POST', body: { targetIds: [2] } },
  { file: 'moderation/logs.js', method: 'GET' },
  { file: 'moderation/punish-user.js', method: 'POST', body: { targetId: 2, action: 'ban', durationMs: 3600000 } },
  { file: 'moderation/warn-user.js', method: 'POST', body: { targetId: 2, reason: 'test' } },
  { file: 'review/list.js', method: 'GET' },
  { file: 'review/decision.js', method: 'POST', body: { path: '/drafts/x.html', decision: 'accept' } },
  { file: 'moderation/report-list.js', method: 'GET' },
  { file: 'moderation/report-stats.js', method: 'GET' },
  { file: 'moderation/report-decision.js', method: 'POST', body: { id: 1, decision: 'accept' } },
  { file: 'review/tag-decision.js', method: 'POST', body: { id: 1, decision: 'accept' } },

  // —— 用户管理 ——
  { file: 'moderation/set-admin.js', method: 'POST', body: { username: 'someone', admin: true } },
  { file: 'moderation/set-trusted.js', method: 'POST', body: { targetId: 2, trusted: true } },
  { file: 'account/resync-username.js', method: 'POST', body: { userId: 2 } },

  // —— 运维 ——
  { file: 'ops/rebuild.js', method: 'POST', body: { type: 'backlinks' } },
  { file: 'search/rebuild.js', method: 'POST', body: {} },
  { file: 'ops/backfill-files.js', method: 'POST', body: {} },
  { file: 'ops/import-pages.js', method: 'POST', body: {} },
  { file: 'meta/logs.js', method: 'GET' },
];

// ============================================================
// 逐个跑
// ============================================================

console.log('用例：已登录的普通用户（非站长 / 非管理员）调用管理端点\n');

for (const ep of ENDPOINTS) {
  const full = path.join(ROOT, 'functions', 'api', ep.file);

  if (!fs.existsSync(full)) {
    check(ep.file, false, '文件不存在');
    continue;
  }

  let mod;
  try {
    mod = await import('file:///' + full.replace(/\\/g, '/'));
  } catch (e) {
    check(ep.file, false, '加载失败: ' + e.message);
    continue;
  }

  // 端点可能导出 onRequest / onRequestGet / onRequestPost
  const handler =
    (ep.method === 'GET' ? mod.onRequestGet : mod.onRequestPost) || mod.onRequest;

  if (typeof handler !== 'function') {
    check(ep.file, false, '找不到 handler');
    continue;
  }

  const url = 'https://facesworld.gn0.cc/api/' + ep.file.replace(/\.js$/, '');
  const req = makeRequest(url, ep.method, ep.body, 'sid=plain-user-token');
  const env = makeEnv(PLAIN_SESSION);

  let status;
  let bodyText = '';
  try {
    const resp = await handler({
      request: req,
      env,
      params: {},
      next: async () => new Response('should not reach next'),
      waitUntil: () => {},
    });
    status = resp.status;
    try {
      bodyText = await resp.clone().text();
    } catch (e) {}
  } catch (e) {
    check(ep.file, false, '抛异常: ' + e.message);
    continue;
  }

  const ok = status === 403;
  check(
    ep.file,
    ok,
    ok ? '' : 'status=' + status + ' ' + bodyText.slice(0, 100),
  );
}

// ============================================================
// 对照组：同样这些端点，未登录应该是 401
// ============================================================
//
// 401 与 403 的区别很重要：401 = "不知道你是谁"，403 = "知道你是谁但你没权限"。
// 如果某个端点对未登录用户返回 403，说明它压根没检查登录态。

console.log('\n对照组：未登录调用同一批端点应返回 401\n');

for (const ep of ENDPOINTS) {
  const full = path.join(ROOT, 'functions', 'api', ep.file);
  if (!fs.existsSync(full)) continue;

  let mod;
  try {
    mod = await import('file:///' + full.replace(/\\/g, '/'));
  } catch (e) {
    continue;
  }

  const handler =
    (ep.method === 'GET' ? mod.onRequestGet : mod.onRequestPost) || mod.onRequest;
  if (typeof handler !== 'function') continue;

  const url = 'https://facesworld.gn0.cc/api/' + ep.file.replace(/\.js$/, '');
  // 不带 Cookie
  const req = makeRequest(url, ep.method, ep.body, null);
  // 会话查询返回 null = 未登录
  const env = makeEnv(null);

  let status;
  try {
    const resp = await handler({
      request: req,
      env,
      params: {},
      next: async () => new Response('should not reach next'),
      waitUntil: () => {},
    });
    status = resp.status;
  } catch (e) {
    check(ep.file + '（未登录）', false, '抛异常: ' + e.message);
    continue;
  }

  check(ep.file + '（未登录）', status === 401, 'status=' + status);
}

// ============================================================
// 反向对照：站长应该能进（不是 403）
// ============================================================
//
// 只挑一个不依赖外部服务（GitHub / 网络）的端点做正向验证。
// admin-logs 读 D1，假 DB 返回空列表即可，最干净。

console.log('\n反向对照：站长不应被 403 拦住\n');

{
  const ownerSession = Object.assign({}, PLAIN_SESSION, {
    id: 1,
    username: 'owner',
    is_owner: 1,
    is_admin: 1,
  });

  const full = path.join(ROOT, 'functions', 'api', 'moderation', 'logs.js');
  const mod = await import('file:///' + full.replace(/\\/g, '/'));
  const handler = mod.onRequestGet || mod.onRequest;

  const resp = await handler({
    request: makeRequest('https://facesworld.gn0.cc/api/moderation/logs', 'GET', undefined, 'sid=owner-token'),
    env: makeEnv(ownerSession),
    params: {},
    next: async () => new Response('should not reach next'),
    waitUntil: () => {},
  });

  check('站长可访问 admin-logs', resp.status !== 403, 'status=' + resp.status);
}

// ============================================================
// 正向验证：管理员应该能穿过权限门，走到业务校验
// ============================================================

console.log('\n正向：管理员不应被权限门拦住\n');

{
  // review-decision 的权限检查原先埋在业务逻辑之后，本轮提到了入口。
  // 这里确认提前之后，管理员仍能正常走到参数校验（拿到 400 而不是 403）。
  const adminSession = Object.assign({}, PLAIN_SESSION, {
    id: 2,
    username: 'admin',
    is_owner: 0,
    is_admin: 1,
  });

  const full = path.join(ROOT, 'functions', 'api', 'review/decision.js');
  const mod = await import('file:///' + full.replace(/\\/g, '/'));
  const handler = mod.onRequest || mod.onRequestPost;

  const resp = await handler({
    request: makeRequest(
      'https://facesworld.gn0.cc/api/review/decision',
      'POST',
      // 故意传非法 decision：若权限门放行，应该走到参数校验拿到 400
      { type: 'draft', path: 'drafts/x.html', decision: 'nonsense' },
      'sid=admin-token',
    ),
    env: makeEnv(adminSession),
    params: {},
    next: async () => new Response('should not reach next'),
    waitUntil: () => {},
  });

  check(
    '管理员能穿过权限门（拿到业务校验的 400，而非 403）',
    resp.status === 400,
    'status=' + resp.status,
  );
}

// ============================================================
// 信息泄露：非管理员对所有输入应得到同一个 403
// ============================================================

console.log('\n信息泄露：非管理员的错误不应该因输入而变\n');

{
  const full = path.join(ROOT, 'functions', 'api', 'review/decision.js');
  const mod = await import('file:///' + full.replace(/\\/g, '/'));
  const handler = mod.onRequest || mod.onRequestPost;

  const payloads = [
    { type: 'draft', path: 'drafts/x.html', decision: 'nonsense' }, // 非法 decision
    { type: 'bogus', path: 'x', decision: 'approve' }, // 非法 type
    { type: 'draft', path: '../../etc/passwd', decision: 'approve' }, // 非法路径
    {}, // 空体
  ];

  const statuses = [];
  const bodies = [];
  for (const p of payloads) {
    const resp = await handler({
      request: makeRequest(
        'https://facesworld.gn0.cc/api/review/decision',
        'POST',
        p,
        'sid=plain-user-token',
      ),
      env: makeEnv(PLAIN_SESSION),
      params: {},
      next: async () => new Response('should not reach next'),
      waitUntil: () => {},
    });
    statuses.push(resp.status);
    try {
      bodies.push(await resp.clone().text());
    } catch (e) {
      bodies.push('');
    }
  }

  check(
    '四种输入都返回 403',
    statuses.every((s) => s === 403),
    JSON.stringify(statuses),
  );
  check(
    '错误信息不随输入变化（不泄露参数格式）',
    new Set(bodies).size === 1,
    JSON.stringify(bodies.map((b) => b.slice(0, 40))),
  );
}

// ============================================================
// 归档：确认被测清单没有漏掉需要守卫的端点
// ============================================================

console.log('\n完整性：所有用 requireModerator/requireOwner 的端点都在清单里\n');

{
  const apiDir = path.join(ROOT, 'functions', 'api');
  const files = fs.readdirSync(apiDir).filter((f) => f.endsWith('.js'));
  const guarded = [];

  for (const f of files) {
    const src = fs.readFileSync(path.join(apiDir, f), 'utf8');
    if (/requireModerator\s*\(/.test(src) || /requireOwner\s*\(/.test(src)) {
      guarded.push(f);
    }
  }

  const covered = new Set(ENDPOINTS.map((e) => e.file));
  const missing = guarded.filter((f) => !covered.has(f));

  check(
    '没有未覆盖的受守卫端点',
    missing.length === 0,
    missing.length ? '未覆盖: ' + missing.join(', ') : '共 ' + guarded.length + ' 个',
  );
}

console.log('\n' + (failures === 0 ? '全部通过' : '失败 ' + failures + ' 项'));
process.exitCode = failures === 0 ? 0 : 1;
