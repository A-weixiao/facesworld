// POST /api/account/update-preferences
//   { tabSize?, notifyLike?, notifyReply?, notifyMention?, stylePluginId? }
//
// showFrame 已移除：编辑器固定按完整框架模式工作。
// 权限：登录用户
//
// 仅更新请求体中出现的字段，未出现的字段保持不变。

import { requireLogin } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';

const VALID_TAB_SIZES = [1, 2, 3, 4, 5, 6, 8, 10, 12];

export async function onRequest(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const sets = [];
  const vals = [];

  if (body.tabSize !== undefined) {
    const tabSize = Number(body.tabSize);
    if (VALID_TAB_SIZES.indexOf(tabSize) === -1) {
      return json({ error: '无效的缩进值' }, 400);
    }
    sets.push('tab_size = ?');
    vals.push(tabSize);
  }

  if (body.notifyLike !== undefined) {
    sets.push('notify_like = ?');
    vals.push(body.notifyLike ? 1 : 0);
  }
  if (body.notifyReply !== undefined) {
    sets.push('notify_reply = ?');
    vals.push(body.notifyReply ? 1 : 0);
  }
  if (body.notifyMention !== undefined) {
    sets.push('notify_mention = ?');
    vals.push(body.notifyMention ? 1 : 0);
  }

  // 样式插件：存 downloads.id，空串表示"不使用任何样式插件"。
  //
  // 为什么要校验它确实是「当前用户已启用、且是 CSS 的站内插件」：
  //   style_plugin_id 会被前端直接拼成 <link href>。
  //   如果不校验，用户可以把这个字段改成任意 URL（含站外地址），
  //   等于让任何人在自己的页面上加载任意第三方 CSS —— 那是 CSS 注入。
  //   所以这里必须回查 user_plugins + downloads 两张表确认归属。
  if (body.stylePluginId !== undefined) {
    const raw = String(body.stylePluginId || '').trim();

    if (!raw) {
      sets.push('style_plugin_id = ?');
      vals.push('');
    } else {
      let row = null;
      try {
        row = await env.DB.prepare(
          'SELECT d.main_file_url ' +
            'FROM user_plugins u ' +
            'JOIN downloads d ON u.download_id = d.id ' +
            "WHERE u.user_id = ? AND d.id = ? AND d.plugin_type = 'internal' " +
            "AND d.status = 'approved'",
        )
          .bind(user.id, raw)
          .first();
      } catch (e) {
        return json({ error: '样式插件表不可用' }, 500);
      }

      if (!row) return json({ error: '该插件未启用或不存在' }, 400);

      // 只接受 CSS 主文件
      const url = String(row.main_file_url || '').split(/[?#]/)[0];
      if (!/\.css$/i.test(url)) {
        return json({ error: '该插件不是样式插件' }, 400);
      }

      sets.push('style_plugin_id = ?');
      vals.push(raw);
    }
  }

  if (!sets.length) {
    return json({ error: '没有要更新的内容' }, 400);
  }

  try {
    vals.push(user.id);
    await env.DB.prepare('UPDATE users SET ' + sets.join(', ') + ' WHERE id = ?')
      .bind(...vals)
      .run();

    return json({ success: true });
  } catch (e) {
    // style_plugin_id 列可能还没建（老环境）。给出可操作的提示，
    // 而不是把 SQL 错误直接抛给用户。
    if (/no such column.*style_plugin_id/i.test(String(e.message || ''))) {
      return json(
        {
          error: '样式偏好暂不可用：数据库缺少 style_plugin_id 列。请站长执行一次迁移。',
          needMigration: 'ALTER TABLE users ADD COLUMN style_plugin_id TEXT DEFAULT \'\'',
        },
        500,
      );
    }
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
