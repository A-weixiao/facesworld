// 基于 D1 的固定窗口限流
//
// 窗口对齐到 windowMs 的整数倍，边界不滑动：t=4:59 用满额度，t=5:01
// 重置。限流表故障时放行，宁可漏拦不可误拦。

/**
 * @param {object} env
 * @param {string} key 通常形如 '<action>:<ip>' 或 '<action>:<userId>'
 * @param {number} windowMs
 * @param {number} maxCount
 * @param {object} [context] Worker 的 context。传入时会用 waitUntil 兜住
 *   清理语句，否则清理可能随 Worker 返回而被取消。
 * @returns {{ok: boolean, count: number, remaining: number}}
 */
export async function checkRateLimit(env, key, windowMs, maxCount, context) {
  const now = Date.now();
  const windowStart = Math.floor(now / windowMs) * windowMs;

  try {
    // 原子递增，RETURNING 取回最新计数
    const row = await env.DB.prepare(
      'INSERT INTO rate_limit (key, window_start, count) VALUES (?, ?, 1) ' +
        'ON CONFLICT(key, window_start) DO UPDATE SET count = count + 1 ' +
        'RETURNING count',
    )
      .bind(key, windowStart)
      .first();

    const count = (row && row.count) || 1;

    // 1% 概率顺带清理 24 小时前的记录，防止表无限增长。
    //
    // 必须放进 waitUntil：Worker 在响应返回后会被尽快回收，裸的 promise
    // 可能还没发出就没了 —— 清理永远不发生，表只增不减。挂到 waitUntil
    // 上，运行时才会等它跑完。
    if (Math.random() < 0.01) {
      const cleanup = env.DB.prepare('DELETE FROM rate_limit WHERE window_start < ?')
        .bind(now - 24 * 60 * 60 * 1000)
        .run()
        .catch(function () {});

      if (context && typeof context.waitUntil === 'function') {
        context.waitUntil(cleanup);
      }
    }

    return {
      ok: count <= maxCount,
      count: count,
      remaining: Math.max(0, maxCount - count),
    };
  } catch (e) {
    console.warn('[ratelimit] 失败:', e.message);
    return { ok: true, count: 0, remaining: maxCount };
  }
}

// Cloudflare 边缘注入 CF-Connecting-IP，可直接用作客户端标识
export function getClientIP(request) {
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}
