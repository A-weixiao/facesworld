// 镜像调度器
//
// pages.json 与 drafts.json 是 D1 的镜像文件，由 pages.js / drafts.js
// 调用 scheduleMirror 触发。为避免每次写库都触发镜像，此处以 meta 表
// 记录上次镜像时间，仅当间隔超过 MIRROR_INTERVAL_MS 时才执行 dump。
//
// 用法：
//   export const scheduleMirror = makeScheduler(
//     'last_pages_mirror', 'pages', dumpToGitHub
//   );
//   scheduleMirror(token, env, context);

export const MIRROR_INTERVAL_MS = 6 * 60 * 60 * 1000;

export function makeScheduler(metaKey, label, dumpFn) {
  return function scheduleMirror(token, env, context) {
    // 无 waitUntil 时跳过。该情况仅出现在非 Worker 环境或单元测试中。
    if (!context || typeof context.waitUntil !== 'function') return;
    context.waitUntil(
      (async function () {
        try {
          const now = Date.now();
          const row = await env.DB.prepare('SELECT value FROM meta WHERE key = ?')
            .bind(metaKey)
            .first();
          const last = row ? Number(row.value) || 0 : 0;

          if (now - last < MIRROR_INTERVAL_MS) return;

          await dumpFn(token, env);

          await env.DB.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)')
            .bind(metaKey, String(now))
            .run();
        } catch (e) {
          console.error('[' + label + '] 镜像失败:', e.message);
        }
      })(),
    );
  };
}
