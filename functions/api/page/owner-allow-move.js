// POST /api/page/owner-allow-move  { path }
// 权限：仅站长
// 用途：站长对自己创建的页面授权 allowMoveByAdmin = true，
//       允许管理员在凑够票数后移动该页面

import { getUserFromRequest } from '../../_lib/auth.js';
import { json } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { getInstallationToken } from '../../_lib/github.js';
import { getPage, upsertPage, scheduleMirror } from '../../_lib/pages.js';

export async function onRequest(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  if (!user.is_owner) {
    return json({ error: '只有站长可以操作' }, 403);
  }

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: '请求格式错误' }, 400);
  }

  const pagePath = (body.path || '').trim().replace(/^\//, '');
  if (!pagePath || !/^[a-z0-9_\-]+\.html?$/.test(pagePath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const token = await getInstallationToken(env);

    const record = await getPage(env, pagePath);
    if (!record) return json({ error: '找不到该页面' }, 404);

    if (record.authorId == null) {
      return json({ error: '此页面缺少 authorId，无法验证作者身份' }, 400);
    }
    if (record.authorId !== user.id) {
      return json({ error: '只能授权自己创建的页面' }, 403);
    }

    record.allowMoveByAdmin = true;
    record.moveVotes = [];
    record.moveVoteTarget = null;

    await upsertPage(env, record);
    scheduleMirror(token, env, context);

    return json({ success: true });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
