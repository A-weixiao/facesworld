// POST /api/draft/rename  { path, title }
// 权限：草稿作者本人 / 站长
// 用途：修改草稿标题（drafts 表的 title 字段）
//
// 不改文件名。改名涉及 GitHub 文件移动，风险较大，暂不支持。

import { requireLogin } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { getDraft, upsertDraft, scheduleDraftsMirror } from '../../_lib/drafts.js';
import { getInstallationToken } from '../../_lib/github.js';
import { checkRateLimit } from '../../_lib/ratelimit.js';

const MAX_TITLE = 200;

export async function onRequest(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  // 改标题的限流：这个操作会改 D1 并触发镜像节流，不该被脚本刷。
  const rl = await checkRateLimit(env, 'draft-rename:' + user.id, 60 * 1000, 20, context);
  if (!rl.ok) {
    return json({ error: '操作过于频繁，请稍后再试' }, 429);
  }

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
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
