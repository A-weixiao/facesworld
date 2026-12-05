// 错误日志工具
// 依赖：无
//
// 用法：
//   try {
//     await doSomething();
//   } catch (e) {
//     await logError(env, 'putFile', e, { path: 'xxx.html' }, context);
//     throw e;
//   }
//
// 设计：
//   写入失败不抛异常，不影响主流程。
//   仅保留最近 7 天，由 bootstrap 的惰性清理负责。
//   5 分钟内相同的 source + message 不重复写入。
//
// context 可选。传入时会把告警 webhook 挂到 waitUntil 上——否则那个
// fire-and-forget 的 fetch 可能随 Worker 返回被取消，而告警恰恰是最需要
// 送达的一类请求。

export async function logError(env, source, error, context, ctx) {
  if (!env || !env.DB) return;

  // 第四个参数历史上是"错误上下文对象"，第五个才是 Worker context。
  // 调用方可能只传四个（不带 waitUntil），此时 ctx 为 undefined。
  const workerContext = ctx && typeof ctx.waitUntil === 'function' ? ctx : null;

  const message =
    error && error.message
      ? String(error.message).slice(0, 500)
      : String(error || '').slice(0, 500);
  const stack = error && error.stack ? String(error.stack).slice(0, 2000) : null;

  // context 长度上限 1000 字符。序列化失败时置空。
  let ctxStr = null;
  if (context != null) {
    try {
      ctxStr =
        typeof context === 'string'
          ? context.slice(0, 1000)
          : JSON.stringify(context).slice(0, 1000);
    } catch (e) {
      ctxStr = null;
    }
  }

  try {
    // 5 分钟内相同的 source + message 视为同一次错误，不重复写入
    const recent = await env.DB.prepare(
      'SELECT id FROM error_logs WHERE source = ? AND message = ? AND created_at > ? LIMIT 1',
    )
      .bind(source, message, Date.now() - 5 * 60 * 1000)
      .first();

    if (recent) return;

    if (env.WEBHOOK_URL) {
      // 飞书/企业微信/Discord/Telegram 皆可用（大部分支持 text 或 content 字段）
      const payload = {
        msgtype: 'text',
        text: { content: `🚨 网站异常\n来源: ${source}\n错误: ${message}` },
      };
      const push = fetch(env.WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => {});

      // 有 waitUntil 就交出去，让运行时保证它跑完；
      // 没有则什么都不做——裸 promise 在 Worker 返回后不保证送达。
      if (workerContext) workerContext.waitUntil(push);
    }

    await env.DB.prepare(
      'INSERT INTO error_logs (source, message, stack, context, created_at) ' +
        'VALUES (?, ?, ?, ?, ?)',
    )
      .bind(source, message, stack, ctxStr, Date.now())
      .run();
  } catch (e) {
    // 静默失败
  }
}
