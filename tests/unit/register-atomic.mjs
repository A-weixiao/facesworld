// 注册链路：原子性与 created_at 格式
//
// 这两条都是"看不出来但影响真"的缺陷：
//   1. users 与 user_emails 不是一个事务 → 第二条失败会留下可登录的无邮箱账号
//   2. created_at 存 ISO 字符串 → 读取侧 Number() 得 NaN → 邮箱惩罚永不生效
//
// 用法：node --test tests/unit/register-atomic.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseCreatedAt, emailPenaltyStage } from '../../functions/_lib/email-penalty.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(SITE, rel), 'utf8');

// ============================================================
// 1. created_at 必须存毫秒数
// ============================================================

test('register.js 用 Date.now() 而不是 ISO 字符串', function () {
  const src = read('functions/api/account/register.js');

  assert.equal(
    /new Date\(\)\.toISOString\(\)/.test(src),
    false,
    '仍在使用 toISOString：读侧 Number() 会得到 NaN，邮箱惩罚永不生效',
  );
  assert.ok(src.includes('Date.now()'), '应当用 Date.now() 存毫秒数');
});

test('parseCreatedAt 兼容毫秒数与 ISO 字符串', function () {
  const ms = 1793272464610; // 2026-10-29 附近
  const iso = new Date(ms).toISOString();

  assert.equal(parseCreatedAt(ms), ms, '毫秒数应原样返回');
  assert.equal(parseCreatedAt(iso), ms, 'ISO 字符串应解析成同一个毫秒值');
  assert.equal(parseCreatedAt(String(ms)), ms, '数字字符串应按毫秒处理');
  assert.equal(parseCreatedAt(null), 0);
  assert.equal(parseCreatedAt(''), 0);
  assert.equal(parseCreatedAt('not-a-date'), 0);
});

test('两种写法都能触发电邮惩罚（40 天未绑邮箱 → stage 2）', function () {
  const now = Date.now();
  const created = now - 40 * 24 * 60 * 60 * 1000;

  for (const [label, value] of [
    ['毫秒数', created],
    ['ISO 字符串', new Date(created).toISOString()],
    ['数字字符串', String(created)],
  ]) {
    const stage = emailPenaltyStage(
      { created_at: value, email: null, is_owner: false, banned: false, muted: false },
      now,
    );
    assert.equal(stage.stage, 2, label + ' 的 stage 不对：' + stage.stage);
  }
});

test('90 天以上判 stage 3，7 天以内不惩罚', function () {
  const now = Date.now();
  const base = { email: null, is_owner: false, banned: false, muted: false };

  const old = emailPenaltyStage({ ...base, created_at: now - 100 * 86400000 }, now);
  assert.equal(old.stage, 3);
  assert.equal(old.blocked, true);

  const fresh = emailPenaltyStage({ ...base, created_at: now - 3 * 86400000 }, now);
  assert.equal(fresh.stage, 0);
});

test('已绑邮箱 / 站长 / 封禁都不叠加惩罚', function () {
  const now = Date.now();
  const created = now - 100 * 86400000;
  for (const patch of [{ email: 'a@b.c' }, { is_owner: true }, { banned: true }, { muted: true }]) {
    const r = emailPenaltyStage(
      { created_at: created, email: null, is_owner: false, banned: false, muted: false, ...patch },
      now,
    );
    assert.equal(r.stage, 0, JSON.stringify(patch) + ' 不该被惩罚');
  }
});

// ============================================================
// 2. 注册必须原子
// ============================================================

test('users 与 user_emails 在同一个 DB.batch 里', function () {
  const src = read('functions/api/account/register.js');

  // 必须出现 batch，且两条 INSERT 都在其中
  const batchIdx = src.indexOf('env.DB.batch([');
  assert.notEqual(batchIdx, -1, '没有找到 DB.batch([');

  const batchBody = src.slice(batchIdx, src.indexOf(']);', batchIdx) + 3);
  assert.ok(/INSERT INTO users/.test(batchBody), 'users 插入不在 batch 里');
  assert.ok(/INSERT INTO user_emails/.test(batchBody), 'user_emails 插入不在 batch 里');

  // 不能再出现"batch 之外的 user_emails 写入"
  const outside = src.replace(batchBody, '');
  assert.equal(
    /INSERT INTO user_emails/.test(outside),
    false,
    'batch 之外还有一处 user_emails 写入，说明没改干净',
  );
});

test('user_emails 用 last_insert_rowid 而非 username 定位', function () {
  const src = read('functions/api/account/register.js');
  assert.ok(
    src.includes('last_insert_rowid()'),
    '应当用 last_insert_rowid()：username 没有唯一约束，并发时可能取错行',
  );
});

test('注册失败的错误文本经过 safeErrorText', function () {
  const src = read('functions/api/account/register.js');
  assert.ok(/safeErrorText/.test(src), '公开端点不能把 D1 原文回给匿名请求者');
  assert.equal(
    /return json\(\{ error: '注册失败：' \+ msg \}/.test(src),
    false,
    '仍有直接拼接 msg 的分支',
  );
  assert.equal(
    /return json\(\{ error: '邮箱写入失败：' \+ msg \}/.test(src),
    false,
    '仍有直接拼接 msg 的分支',
  );
});

// ============================================================
// 3. 验证码必须用密码学随机源
// ============================================================

test('验证码不用 Math.random', function () {
  const src = read('functions/api/account/send-email-code.js');
  assert.equal(
    /Math\.random\(\)/.test(src),
    false,
    'Math.random 可被反推：拿到自己的几个码就能猜别人的',
  );
  assert.ok(/crypto\.getRandomValues/.test(src), '应当用 crypto.getRandomValues');
});

test('验证码生成拒绝采样，避免取模偏差', function () {
  const src = read('functions/api/account/send-email-code.js');
  assert.ok(/LIMIT/.test(src), '应当有拒绝采样的上界');
  assert.ok(/while \(!code\)/.test(src), '应当有重抽循环');
});

// ============================================================
// 4. 登录侧：不泄漏账号是否存在
// ============================================================

test('用户不存在与密码错误返回同一句文案', function () {
  const src = read('functions/api/account/login.js');
  const matches = src.match(/用户名或密码错误/g) || [];
  assert.equal(matches.length, 2, '两条分支应返回同一句文案，实际出现 ' + matches.length + ' 次');
});

test('用户不存在时仍执行一次假 PBKDF2（消除时间差）', function () {
  const src = read('functions/api/account/login.js');
  assert.ok(/DUMMY_SALT/.test(src), '缺少假盐');
  assert.ok(/hashPassword\(password, DUMMY_SALT\)/.test(src), '缺少对不存在的用户执行假哈希');
});
