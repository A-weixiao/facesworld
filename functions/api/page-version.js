// GET /api/page-version?path=/xxx.html
// 返回页面文件的 GitHub sha —— 用于前端检测页面是否被更新。
// Cache 20 秒，避免高频请求打爆 GitHub API。

import { json } from '../_lib/auth.js';
import { getInstallationToken, getFileMeta } from '../_lib/github.js';
import { cachedJson } from '../_lib/cache.js';

const CACHE_TTL = 20;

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