// 基于 D1 的固定窗口限流
// 边界不滑动：窗口对齐到 windowMs；t=4:59 用满、t=5:01 重置
// 限流表故障时放行（宁可漏拦，不可误拦）

// key 通常拼成 'action:ip:user'；返回 { ok, count, remaining }
export async function checkRateLimit(env, key, windowMs, maxCount) {
  const now = Date.now();
  const windowStart = Math.floor(now / windowMs) * windowMs;

  try {
    // 原子递增（RETURNING 拿最新值）
    const row = await env.DB.prepare(
      'INSERT INTO rate_limit (key, window_start, count) VALUES (?, ?, 1) ' +
      'ON CONFLICT(key, window_start) DO UPDATE SET count = count + 1 ' +
      'RETURNING count'
    ).bind(key, windowStart).first();

    const count = (row && row.count) || 1;

    // 1% 概率顺手清理 24 小时前的记录，防止表无限增长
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
    console.warn('[ratelimit] 失败:', e.message);
    return { ok: true, count: 0, remaining: maxCount };
  }
}

// Cloudflare 边缘注入 CF-Connecting-IP
export function getClientIP(request) {
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}