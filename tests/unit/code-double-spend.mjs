// 验证码"双花"的并发验证
//
// 背景：/api/account/login-email 用邮箱验证码登录。原实现是 KV get → 比对 → delete，
// 但 KV 的 get/delete 不是原子的：两个并发请求可能都读到同一个码、都通过
// 比对、都建出会话。
//
// 修法：把"谁先消费"的判定挪到 D1，用 checkRateLimit 的那条
//   INSERT ... ON CONFLICT(key, window_start) DO UPDATE SET count = count + 1
//   RETURNING count
// 单语句原子递增。key 绑到 <邮箱>:<验证码>，额度设为 1。
//
// 本测试用 node:sqlite 把那条 SQL 原样跑一遍，并**真开多个进程**去抢同一个
// key —— 单进程同步 API 天然串行，证明不了并发安全，必须多进程。
//
// 跑法：node tests/code-double-spend.mjs

import { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// checkRateLimit 里的那条 SQL，与 functions/_lib/ratelimit.js 一字不差
const CONSUME_SQL =
  'INSERT INTO rate_limit (key, window_start, count) VALUES (?, ?, 1) ' +
  'ON CONFLICT(key, window_start) DO UPDATE SET count = count + 1 ' +
  'RETURNING count';

const SCHEMA = `
  CREATE TABLE rate_limit (
    key TEXT NOT NULL,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (key, window_start)
  );
`;

// ============================================================
// 子进程模式：抢一次，把拿到的 count 打到 stdout
// ============================================================

if (process.argv[2] === '--worker') {
  const dbPath = process.argv[3];
  const key = process.argv[4];
  const windowStart = Number(process.argv[5]);

  const db = new DatabaseSync(dbPath, { timeout: 5000 });
  try {
    const row = db.prepare(CONSUME_SQL).get(key, windowStart);
    process.stdout.write(String(row ? row.count : 0));
  } catch (e) {
    process.stdout.write('ERR:' + e.message);
  }
  db.close();
  process.exit(0);
}

// ============================================================
// 主进程
// ============================================================

let failures = 0;
function check(name, cond, detail) {
  if (!cond) failures++;
  console.log((cond ? 'PASS' : 'FAIL').padEnd(5), name, detail || '');
}

const dbPath = path.join(os.tmpdir(), 'fw-codespend-' + Date.now() + '-' + process.pid + '.db');

// ---- 1. 顺序语义 ----
{
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);

  const stmt = db.prepare(CONSUME_SQL);
  const first = stmt.get('emailcode:a@b.com:123456', 1000);
  const second = stmt.get('emailcode:a@b.com:123456', 1000);

  check('首次消费拿到 count=1（放行）', first.count === 1, 'got ' + first.count);
  check('第二次消费拿到 count=2（拒绝）', second.count === 2, 'got ' + second.count);

  // 换一个验证码 = 换 key，互不影响
  const other = stmt.get('emailcode:a@b.com:654321', 1000);
  check('换验证码不受影响', other.count === 1, 'got ' + other.count);

  db.close();
}

// ---- 2. 真并发：多进程同时抢同一个 key ----
{
  const KEY = 'emailcode:race@b.com:999999';
  const WINDOW = 5000;
  const N = 12;

  const children = [];
  for (let i = 0; i < N; i++) {
    children.push(
      new Promise((resolve) => {
        const p = spawn(
          process.execPath,
          [fileURLToPath(import.meta.url), '--worker', dbPath, KEY, String(WINDOW)],
          { stdio: ['ignore', 'pipe', 'pipe'] },
        );
        let out = '';
        p.stdout.on('data', (d) => (out += d.toString()));
        p.stderr.on('data', (d) => (out += d.toString()));
        p.on('close', () => resolve(out.trim()));
      }),
    );
  }

  const results = await Promise.all(children);
  const nums = results.map(Number).filter((n) => Number.isFinite(n));
  const winners = nums.filter((n) => n === 1).length;
  const errors = results.filter((r) => !Number.isFinite(Number(r)));

  check('并发进程无报错', errors.length === 0, errors.slice(0, 2).join(' | '));
  check(N + ' 个进程都成功写入', nums.length === N, '有效 ' + nums.length);
  check(
    '恰好 1 个进程拿到 count=1（双花被堵住）',
    winners === 1,
    'winners=' + winners + ' 计数=' + JSON.stringify(nums.slice().sort((a, b) => a - b)),
  );
  check(
    '计数是 1..N 的排列（无重复无丢失）',
    JSON.stringify(nums.slice().sort((a, b) => a - b)) ===
      JSON.stringify(Array.from({ length: N }, (_, i) => i + 1)),
  );
}

// ---- 3. D1 故障降级必须失败关闭 ----
//
// checkRateLimit 在 D1 故障时返回 { ok: true, count: 0 }，它自己的语义是
// "宁可漏拦不可误拦"。但在验证码消费这里，"漏拦"就意味着允许双花，
// 所以 login-email.js 额外判断 count === 0 就当拒绝。
{
  function allowed(result) {
    // 复刻 login-email.js 的判断
    return result.ok && result.count !== 0;
  }

  check('D1 故障降级（ok:true,count:0）时拒绝', allowed({ ok: true, count: 0 }) === false);
  check('正常消费（ok:true,count:1）时放行', allowed({ ok: true, count: 1 }) === true);
  check('超额（ok:false,count:2）时拒绝', allowed({ ok: false, count: 2 }) === false);
}

try {
  fs.unlinkSync(dbPath);
} catch (e) {}

console.log('\n' + (failures === 0 ? '全部通过' : '失败 ' + failures + ' 项'));
process.exitCode = failures === 0 ? 0 : 1;
