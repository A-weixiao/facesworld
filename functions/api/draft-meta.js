// ==============================================================
// functions/api/draft-meta.js
// GET /api/draft-meta?path=drafts/xxx.html
// 返回草稿的元数据（page-actions.js 在草稿页显示卡片用）
// 从 D1 读
// ==============================================================

import { json } from '../_lib/auth.js';
import { getDraft } from '../_lib/drafts.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const url = new URL(request.url);
  const draftPath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  if (!/^drafts\/[a-z0-9-]+\.html?$/i.test(draftPath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const rec = await getDraft(env, draftPath);
    if (!rec) return json({ record: null });

    return json({
      record: {
        path: '/' + draftPath,
        title: rec.title || '',
        author: rec.author || '',
        authorId: rec.authorId != null ? rec.authorId : null,
        date: rec.date || '',
        coAuthors: [],
        isDraft: true
      }
    });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}