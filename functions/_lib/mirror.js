// 镜像调度器：距上次镜像超过 MIRROR_INTERVAL_MS 才 dump
// 由 pages.js / drafts.js 共用

export const MIRROR_INTERVAL_MS = 6 * 60 * 60 * 1000;

export function makeScheduler(metaKey, label, dumpFn) {
  return function scheduleMirror(token, env, context) {
    if (!context || typeof context.waitUntil !== 'function') return;
    context.waitUntil(
      (async function() {
        try {
          const now = Date.now();
          const row = await env.DB.prepare(
            "SELECT value FROM meta WHERE key = ?"
          ).bind(metaKey).first();
          const last = row ? Number(row.value) || 0 : 0;

          if (now - last < MIRROR_INTERVAL_MS) return;

          await dumpFn(token, env);

          await env.DB.prepare(
            "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)"
          ).bind(metaKey, String(now)).run();
        } catch (e) {
          console.error('[' + label + '] 镜像失败:', e.message);
        }
      })()
    );
  };
}