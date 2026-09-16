// ==============================================================
// functions/api/update-profile.js
// POST /api/update-profile   body: { bio?, avatar? }
//   bio    — 纯文本，最长 500 字
//   avatar — data:image/png;base64,...（前端已裁剪压缩）
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileMeta, putBinaryFile
} from '../_lib/github.js';

const ALLOWED_EXT = { png: 'png', jpeg: 'jpg', jpg: 'jpg', gif: 'gif', webp: 'webp' };
const MAX_AVATAR_BYTES = 200 * 1024; // 200 KB

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const hasBio    = typeof body.bio === 'string';
  const hasAvatar = typeof body.avatar === 'string';

  if (!hasBio && !hasAvatar) {
    return json({ error: '没有任何要更新的内容' }, 400);
  }

  // ---- 校验 bio ----
  let newBio = null;
  if (hasBio) {
    newBio = body.bio.trim();
    if (newBio.length > 500) {
      return json({ error: '个人简介不能超过 500 字' }, 400);
    }
  }

  // ---- 校验 avatar ----
  let avatarExt = null;
  let avatarBase64 = null;
  if (hasAvatar) {
    const m = body.avatar.match(/^data:image\/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return json({ error: '头像格式不支持' }, 400);
    avatarExt = ALLOWED_EXT[m[1]];
    avatarBase64 = m[2];

    const approxBytes = Math.floor(avatarBase64.length * 3 / 4);
    if (approxBytes > MAX_AVATAR_BYTES) {
      return json({ error: '头像不能超过 200KB（当前约 ' + Math.round(approxBytes / 1024) + 'KB）' }, 400);
    }
  }

  try {
    let newAvatarUrl = null;

    // ---- 保存头像文件到仓库 ----
    if (avatarBase64) {
      const filePath = 'avatars/' + user.username + '.' + avatarExt;
      const token = await getInstallationToken(env);
      const existing = await getFileMeta(token, filePath);
      const sha = existing ? existing.sha : null;

      await putBinaryFile(
        token,
        filePath,
        avatarBase64,
        'Update avatar for ' + user.username,
        sha
      );

      // 加时间戳，强制浏览器刷新缓存
      newAvatarUrl = '/' + filePath + '?t=' + Date.now();
    }

    // ---- 更新数据库 ----
    if (newBio !== null && newAvatarUrl !== null) {
      await env.DB.prepare('UPDATE users SET bio = ?, avatar_url = ? WHERE id = ?')
        .bind(newBio, newAvatarUrl, user.id).run();
    } else if (newBio !== null) {
      await env.DB.prepare('UPDATE users SET bio = ? WHERE id = ?')
        .bind(newBio, user.id).run();
    } else if (newAvatarUrl !== null) {
      await env.DB.prepare('UPDATE users SET avatar_url = ? WHERE id = ?')
        .bind(newAvatarUrl, user.id).run();
    }

    return json({ success: true, bio: newBio, avatar_url: newAvatarUrl });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}