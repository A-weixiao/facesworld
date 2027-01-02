// GET /api/downloads/enabled-css
//
// 列出当前用户「已启用、且主文件是 CSS」的站内插件。
//
// 用途：个人主页的「样式选择」下拉框只该列出可用的样式插件，
// 而不是全部资源（其中可能包含 exe、zip、js）。
//
// 与 /api/downloads/active 的区别：
//   active      已启用的**全部**站内插件（plugins.js 用它注入）
//   enabled-css 其中**主文件是 .css** 的那部分（样式选择用）
//
// 单独开一个端点而不是给 active 加参数，是因为两者的缓存与调用方不同：
// active 每次页面加载都可能调用，这个只在打开设置面板时调用一次。
//
// 权限：登录用户。未登录返回空列表（与 active 一致）。

// 本文件在 functions/api/downloads/ 下，_lib 在 functions/ 下，
// 所以要上溯两级。写成 '../_lib/auth.js' 只到 functions/api/，
// 解析失败会让 Pages 构建整体失败——而 Pages 构建失败时会保留上一个
// 成功部署，表现为"站点正常但所有新提交都不生效"。见
// tests/unit/check-function-imports.mjs。
import { getUserFromRequest } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ plugins: [] });

  try {
    const rows = await env.DB.prepare(
      'SELECT d.id, d.name, d.version, d.main_file_url, d.icon, u.current_version ' +
        'FROM user_plugins u ' +
        'JOIN downloads d ON u.download_id = d.id ' +
        "WHERE u.user_id = ? AND d.plugin_type = 'internal' AND d.status = 'approved' " +
        'ORDER BY d.name COLLATE NOCASE ASC',
    )
      .bind(user.id)
      .all();

    // 只留主文件是 .css 的。
    //
    // 为什么在 JS 里过滤而不是 SQL LIKE：
    //   main_file_url 可能带查询串（例如站外 CDN 的 ?v=1），
    //   SQL 里的 `LIKE '%.css'` 会漏掉这类。这里按路径部分判断。
    const plugins = (rows.results || []).filter(function (p) {
      const url = String(p.main_file_url || '').split(/[?#]/)[0];
      return /\.css$/i.test(url);
    });

    return json({
      plugins: plugins.map(function (p) {
        return {
          id: p.id,
          name: p.name,
          version: p.version,
          currentVersion: p.current_version,
          // 前端要自己插 <link>，所以把地址一起给出
          url: p.main_file_url,
          icon: p.icon || '',
        };
      }),
    });
  } catch (e) {
    // 表不存在 / 列缺失时不报错，只是没有可选样式
    return json({ plugins: [] });
  }
}
