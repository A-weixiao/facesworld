// GET /api/page-version?path=/xxx.html
// 权限：公开
// Cache: 20 秒
//
// 返回页面文件的 GitHub sha，供前端轮询检测页面是否被更新。
// 缓存用于避免高频轮询触发 GitHub API 限流。

import { json } from '../_lib/auth.js';
import { getInstallationToken, getFileMeta } from '../_lib/github.js';
import { cachedJson } from '../_lib/cache.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = (url.searchParams.get('path') || '').trim().replace(/^\//, '');

  if (!/^(drafts\/|sandbox\/)?[a-zA-Z0-9_\-\.]+\.html?$/i.test(path)) {
    return json({ error: '路径不合法' }, 400);
  }

  const res = await cachedJson(context, '/api/page-version?path=' + path, 20, async () => {
    const token = await getInstallationToken(env);
    const meta = await getFileMeta(token, path);
    return { sha: meta ? meta.sha : null };
  });

  const data = await res.json();
  if (!data.sha) return json({ error: '页面不存在' }, 404);
  return json(data);
}