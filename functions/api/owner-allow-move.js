// POST /api/owner-allow-move  { path }
// 权限：仅站长
// 用途：站长对自己创建的页面授权 allowMoveByAdmin = true，
//       允许管理员在凑够票数后移动该页面

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken } from '../_lib/github.js';
import { getPage, upsertPage, scheduleMirror } from '../_lib/pages.js';

export async function onRequestPost(context) {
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
    return json({ error: e.message || String(e) }, 500);
  }
}

// Pages 部署兼容：只导出 onRequestPost 的路由在本站的构建形态下不会被
// 注册（实测 POST 返回 404），而导出 onRequest 的路由正常。此处补一个
// 方法感知的分发入口，避免把 GET 也错误地送进 POST 处理器。
export async function onRequest(context) {
  const method = context.request.method;
  if (method !== 'POST') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'POST', 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  return onRequestPost(context);
}
