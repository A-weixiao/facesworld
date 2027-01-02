// GET /api/downloads/active
// 返回当前用户已启用的站内插件列表
import { getUserFromRequest } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);
  if (!user) return json({ plugins: [] });

  try {
    const rows = await env.DB.prepare(
      'SELECT d.id, d.name, d.main_file_url, d.version, u.current_version ' +
        'FROM user_plugins u ' +
        'JOIN downloads d ON u.download_id = d.id ' +
        "WHERE u.user_id = ? AND d.plugin_type = 'internal' AND d.status = 'approved'",
    )
      .bind(user.id)
      .all();

    return json({ plugins: rows.results || [] });
  } catch (e) {
    return json({ plugins: [] });
  }
}
