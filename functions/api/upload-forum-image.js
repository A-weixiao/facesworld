// ==============================================================
// functions/api/upload-forum-image.js
// POST /api/upload-forum-image   body: { image: 'data:image/png;base64,...' }
// 上传评论图片到 GitHub，返回可访问 URL
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import { getInstallationToken, putBinaryFile } from '../_lib/github.js';

const MAX_BYTES = 2 * 1024 * 1024;   // 2MB
const ALLOWED = { png: 'png', jpeg: 'jpg', jpg: 'jpg', gif: 'gif', webp: 'webp' };

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const dataUrl = String(body.image || '');
  const m = dataUrl.match(/^data:image\/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return json({ error: '图片格式不支持' }, 400);

  const ext = ALLOWED[m[1]];
  const base64 = m[2];
  const approxBytes = Math.floor(base64.length * 3 / 4);
  if (approxBytes > MAX_BYTES) {
    return json({ error: '图片不能超过 2MB（当前约 ' + Math.round(approxBytes / 1024) + 'KB）' }, 400);
  }

  const ts = Date.now();
  const rnd = Math.random().toString(36).slice(2, 8);
  const filePath = 'forum-images/' + ts + '-' + rnd + '.' + ext;

  try {
    const token = await getInstallationToken(env);
    await putBinaryFile(
      token,
      filePath,
      base64,
      'Forum image by ' + user.username
    );
    return json({ success: true, url: '/' + filePath });
  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}