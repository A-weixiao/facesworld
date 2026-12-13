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
    //
    // tags / target 必须一起返回。
    //   · 少了 tags，工具卡片的「标签」面板拿不到初始值（js/page-actions/tags.js
    //     读 record.tags，取不到就当空数组），作者会以为自己这篇没有标签。
    //
    // 不再返回 status：草稿表里那一列恒为 'revision'（创建时写死、之后
    // 从不更新），审核状态实际存在 draft_reviews。留着它只会误导调用方。
    // `GET /api/draft`（列表）字段集与这里保持一致。
    return json({
      record: {
        path: '/' + draftPath,
        title: rec.title || '',
        author: rec.author || '',
        authorId: rec.authorId != null ? rec.authorId : null,
        date: rec.date || '',
        tags: Array.isArray(rec.tags) ? rec.tags : [],
        target: rec.target || 'main',
        coAuthors: [],
        isDraft: true,
        theme: rec.theme || '',
      },
    });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}
