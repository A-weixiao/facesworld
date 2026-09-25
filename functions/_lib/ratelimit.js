// ==============================================================
// functions/_lib/ratelimit.js
// 基于 D1 的滑动窗口限流
//
//  用法：
//    const rl = await checkRateLimit(env, 'login:1.2.3.4:alice', 5*60*1000, 10);
//    if (!rl.ok) return json({ error: '...' }, 429);
//
//  原理：按 key + 固定时间窗口计数。窗口边界不是滑动的——
//  比如 5 分钟窗口、限 10 次，用户在 t=4:59 用 10 次、t=5:01
//  再用 10 次，短时间打 20 次。对独立站点足够。
// ==============================================================

/**
 * @param env D1 环境
 * @param key 限流键（拼接 IP / userId / 动作）
 * @param windowMs 窗口长度（毫秒）
 * @param maxCount 窗口内最大次数
 * @returns {Promise<{ok: boolean, count: number, remaining: number}>}
 */
export async function checkRateLimit(env, key, windowMs, maxCount) {
  const now = Date.now();
  const windowStart = Math.floor(now / windowMs) * windowMs;

  try {
    //  原子递增（RETURNING 拿最新值）
    const row = await env.DB.prepare(
      'INSERT INTO rate_limit (key, window_start, count) VALUES (?, ?, 1) ' +
      'ON CONFLICT(key, window_start) DO UPDATE SET count = count + 1 ' +
      'RETURNING count'
    ).bind(key, windowStart).first();

    const count = (row && row.count) || 1;

    //  1% 概率顺手清理 24 小时前的记录（防止表无限增长）
    if (Math.random() < 0.01) {
      env.DB.prepare('DELETE FROM rate_limit WHERE window_start < ?')
        .bind(now - 24 * 60 * 60 * 1000)
        .run()
        .catch(function () {});
    }

    return {
      ok: count <= maxCount,
      count: count,
      remaining: Math.max(0, maxCount - count)
    };
  } catch (e) {
    //  限流表故障时放行（宁可漏拦，不可误拦）
    console.warn('[ratelimit] 失败:', e.message);
    return { ok: true, count: 0, remaining: maxCount };
  }
}

/** 取客户端 IP（Cloudflare 会在边缘注入 CF-Connecting-IP） */
export function getClientIP(request) {
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}