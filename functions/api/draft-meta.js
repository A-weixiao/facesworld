// ==============================================================
// functions/api/draft-meta.js
// GET /api/draft-meta?path=drafts/xxx.html
// 返回草稿的元数据（page-actions.js 在草稿页显示卡片用）
// ==============================================================

import { json } from '../_lib/auth.js';
import { getInstallationToken, getFileRaw } from '../_lib/github.js';

const DRAFTS_FILE = 'drafts.json';

export async function onRequestGet(context) {
  const { request, env } = context;

  const url = new URL(request.url);
  const draftPath = (url.searchParams.get('path') || '').trim().replace(/^\//, '');
  if (!/^drafts\/[a-z0-9-]+\.html?$/i.test(draftPath)) {
    return json({ error: '路径不合法' }, 400);
  }

  try {
    const token = await getInstallationToken(env);
    const raw = await getFileRaw(token, DRAFTS_FILE);
    if (!raw) return json({ record: null });

    let drafts;
    try { drafts = JSON.parse(raw); }
    catch (e) { return json({ error: 'drafts.json 格式错误' }, 500); }
    if (!Array.isArray(drafts)) return json({ record: null });

    const rec = drafts.find(function (d) { return d && d.path === draftPath; });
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