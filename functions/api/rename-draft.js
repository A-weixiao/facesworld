// POST /api/rename-draft  { path, title }
// 权限：草稿作者本人 / 站长
// 用途：修改草稿标题（drafts 表的 title 字段）
//
// 不改文件名。改名涉及 GitHub 文件移动，风险较大，暂不支持。

import { json, requireLogin, readJsonBody } from '../_lib/auth.js';
import { getDraft, upsertDraft, scheduleDraftsMirror } from '../_lib/drafts.js';
import { getInstallationToken } from '../_lib/github.js';

const MAX_TITLE = 200;

export async function onRequestPost(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const draftPath = String(body.path || '')
    .trim()
    .replace(/^\//, '');
  const title = String(body.title || '').trim();

  if (!/^drafts\/[a-z0-9_\-]+\.html$/i.test(draftPath)) {
    return json({ error: '路径不合法' }, 400);
  }
  if (!title) {
    return json({ error: '标题不能为空' }, 400);
  }
  if (title.length > MAX_TITLE) {
    return json({ error: '标题不能超过 ' + MAX_TITLE + ' 字' }, 400);
  }

  try {
    const record = await getDraft(env, draftPath);
    if (!record) return json({ error: '找不到该草稿' }, 404);
    if (record.authorId == null) {
      return json({ error: '草稿缺少 authorId' }, 400);
    }
    if (record.authorId !== user.id && !user.is_owner) {
      return json({ error: '只能改自己的草稿' }, 403);
    }

    record.title = title;
    await upsertDraft(env, record);

    const token = await getInstallationToken(env);
    scheduleDraftsMirror(token, env, context);

    return json({ success: true, title: title });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}

// Pages 兼容入口。
//
// 背景：本站在当前部署形态下，只导出 onRequestPost 的路由不会被注册
// （实测 POST 返回 404）；导出 onRequest 的路由正常。
//
// 因此统一用 onRequest 承接，直接转发给 onRequestPost。这里刻意不做
// 方法判断：此前加过"非 POST 返回 405"的分支，但 context.request.method
// 在该运行时下未能稳定取到，导致所有写请求被误判成 405（全站写操作
// 不可用）。直接转发则不存在这个风险——GET 进入处理器后会因请求体为空
// 返回 400，没有任何副作用。
export async function onRequest(context) {
  return onRequestPost(context);
}
