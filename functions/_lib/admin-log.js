// 管理员操作日志工具
// 依赖：无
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
// 写入方式为同步。管理操作频率低，额外延迟可接受。
// 写入失败不抛异常，仅打印警告，不阻断主流程。
// details 为自由 JSON，前端按 action 类型渲染。

export async function logAction(env, actor, entry) {
  if (!env || !env.DB || !actor || !actor.id) return;

  const action = String((entry && entry.action) || '').trim();
  if (!action) return;

  const targetType = entry.targetType ? String(entry.targetType) : null;
  const targetId = entry.targetId != null ? String(entry.targetId) : null;
  const targetName = entry.targetName != null ? String(entry.targetName).slice(0, 200) : null;

  // details 长度上限 2000 字符。序列化失败或超长时截断而非丢弃。
  let details = null;
  if (entry.details != null) {
    try {
      details =
        typeof entry.details === 'string'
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
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(
        actor.id,
        actor.username || '',
        action,
        targetType,
        targetId,
        targetName,
        details,
        Date.now(),
      )
      .run();
  } catch (e) {
    console.warn('[admin-log] 写入失败:', e.message);
  }
}
