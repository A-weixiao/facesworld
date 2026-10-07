// 管理员操作日志工具
//
// 用法：
//   await logAction(env, user, {
//     action: 'review_approve',
//     targetType: 'draft',
//     targetId: 'drafts/xxx.html',
//     targetName: '《某草稿》',
//     details: { reason: '' }
//   });
//
// 设计：
//   · 同步写库 —— 管理动作不频繁，多 20ms 不心疼
//   · 失败不抛异常 —— 日志写不进去不应该阻断主流程
//   · details 是自由 JSON，前端展示时按 action 类型渲染

export async function logAction(env, actor, entry) {
  if (!env || !env.DB || !actor || !actor.id) return;

  const action = String(entry && entry.action || '').trim();
  if (!action) return;

  const targetType = entry.targetType ? String(entry.targetType) : null;
  const targetId = entry.targetId != null ? String(entry.targetId) : null;
  const targetName = entry.targetName != null ? String(entry.targetName).slice(0, 200) : null;

  let details = null;
  if (entry.details != null) {
    try {
      details = typeof entry.details === 'string'
        ? entry.details.slice(0, 2000)
        : JSON.stringify(entry.details).slice(0, 2000);
    } catch (e) {
      details = null;
    }
  }

  try {
    await env.DB.prepare(
      'INSERT INTO admin_logs ' +
      '(actor_id, actor_name, action, target_type, target_id, target_name, details, created_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(
      actor.id,
      actor.username || '',
      action,
      targetType,
      targetId,
      targetName,
      details,
      Date.now()
    ).run();
  } catch (e) {
    console.warn('[admin-log] 写入失败:', e.message);
  }
}