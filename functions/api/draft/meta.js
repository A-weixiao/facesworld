// GET /api/draft/meta?path=drafts/xxx.html
// 权限：公开
// 用途：读取草稿元数据，供 page-actions.js 在草稿页显示工具卡片

import { json } from '../../_lib/auth.js';
import { safeErrorText } from '../../_lib/util.js';
import { getDraft } from '../../_lib/drafts.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const url = new URL(request.url);
  const draftPath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  if (!/^drafts\/(?:theme_)?[a-z0-9_\-]+(?:\.css)?\.html$/i.test(draftPath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const rec = await getDraft(env, draftPath);
    if (!rec) return json({ record: null });

    // 草稿不设共同创作者，coAuthors 固定返回空数组，
    // 使前端渲染逻辑与正式页面保持一致。
    return json({
      record: {
        path: '/' + draftPath,
        title: rec.title || '',
        author: rec.author || '',
        authorId: rec.authorId != null ? rec.authorId : null,
        date: rec.date || '',
        coAuthors: [],
        isDraft: true,
        theme: rec.theme || '',
      },
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
