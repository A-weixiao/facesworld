// ==============================================================
// functions/api/update-profile.js
// POST /api/update-profile   body: { bio?, bio_css?, avatar? }
//   bio     — 已转成 HTML（<p>…</p>）的简介正文
//   bio_css — 用户自定义 CSS（只作用于 .user-bio 内）
//   avatar  — data:image/png;base64,...
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileMeta, putBinaryFile
} from '../_lib/github.js';

const ALLOWED_EXT = { png: 'png', jpeg: 'jpg', jpg: 'jpg', gif: 'gif', webp: 'webp' };
const MAX_AVATAR_BYTES = 200 * 1024;
const MAX_BIO_LENGTH = 20000;
const MAX_CSS_LENGTH = 20000;

// ---------- HTML 过滤（黑名单） ----------
function sanitizeBioHtml(html) {
  // 删危险标签（含闭合）
  html = html.replace(
    /<\/?(script|style|iframe|object|embed|link|meta|form|input|textarea|select|button|base|svg|math)[^>]*>/gi,
    ''
  );
  // 删 on* 事件属性
  html = html.replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // 删 javascript: 协议
  html = html.replace(
    /(href|src)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi,
    ''
  );
  // 删 srcdoc / formaction
  html = html.replace(/\s(srcdoc|formaction)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  return html;
}

// ---------- CSS 过滤 ----------
function sanitizeBioCss(css) {
  css = css.replace(/<\/style/gi, '');
  css = css.replace(/@import/gi, '');
  css = css.replace(/url\s*\(\s*['"]?\s*javascript:/gi, '');
  css = css.replace(/expression\s*\(/gi, '');
  css = css.replace(/behavior\s*:/gi, '');
  return css;
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: '请求格式错误' }, 400); }

  const hasBio    = typeof body.bio === 'string';
  const hasCss    = typeof body.bio_css === 'string';
  const hasAvatar = typeof body.avatar === 'string';

  if (!hasBio && !hasCss && !hasAvatar) {
    return json({ error: '没有任何要更新的内容' }, 400);
  }

  // ---- bio ----
  let newBio = null;
  if (hasBio) {
    newBio = body.bio.trim();
    if (newBio.length > MAX_BIO_LENGTH) {
      return json({ error: '个人简介不能超过 ' + MAX_BIO_LENGTH + ' 字符' }, 400);
    }
    newBio = sanitizeBioHtml(newBio);
  }

  // ---- bio_css ----
  let newCss = null;
  if (hasCss) {
    newCss = body.bio_css.trim();
    if (newCss.length > MAX_CSS_LENGTH) {
      return json({ error: 'CSS 不能超过 ' + MAX_CSS_LENGTH + ' 字符' }, 400);
    }
    newCss = sanitizeBioCss(newCss);
  }

  // ---- avatar ----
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

      newAvatarUrl = '/' + filePath + '?t=' + Date.now();
    }

    // ---- 更新数据库 ----
    const sets = [];
    const vals = [];
    if (newBio !== null) { sets.push('bio = ?');     vals.push(newBio); }
    if (newCss !== null) { sets.push('bio_css = ?'); vals.push(newCss); }
    if (newAvatarUrl !== null) { sets.push('avatar_url = ?'); vals.push(newAvatarUrl); }
    vals.push(user.id);

    const stmt = env.DB.prepare('UPDATE users SET ' + sets.join(', ') + ' WHERE id = ?');
    await stmt.bind(...vals).run();

    return json({ success: true, bio: newBio, bio_css: newCss, avatar_url: newAvatarUrl });

  } catch (e) {
    return json({ error: e.message || String(e) }, 500);
  }
}