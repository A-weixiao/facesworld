// GET /api/page/version?path=/xxx.html
// 权限：公开
// Cache: 20 秒
//
// 返回页面文件的 GitHub sha，供前端轮询检测页面是否被更新。
// 缓存用于避免高频轮询触发 GitHub API 限流。
//
// 路径校验使用 isValidCommentPath，覆盖草稿与所有子站前缀下的页面。
// 更新检测对这三类内容均有意义。

import { json } from '../../_lib/auth.js';
import { getInstallationToken, getFileMeta } from '../../_lib/github.js';
import { cachedJson } from '../../_lib/cache.js';
import { isValidCommentPath } from '../../_lib/util.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = (url.searchParams.get('path') || '').trim().replace(/^\//, '');

  if (!isValidCommentPath(path)) {
    return json({ error: '路径不合法' }, 400);
  }

  const res = await cachedJson(context, '/api/page/version?path=' + path, 20, async () => {
    const token = await getInstallationToken(env);
    const meta = await getFileMeta(token, path);
    return { sha: meta ? meta.sha : null };
  });

  const data = await res.json();
  if (!data.sha) return json({ error: '页面不存在' }, 404);
  return json(data);
}
