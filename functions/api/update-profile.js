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

// ---------- HTML 白名单过滤 ----------
var ALLOWED_TAGS = {
  P: 1, BR: 1, B: 1, I: 1, EM: 1, STRONG: 1, S: 1, DEL: 1, U: 1,
  UL: 1, OL: 1, LI: 1, BLOCKQUOTE: 1, CODE: 1, PRE: 1,
  H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1,
  A: 1, SPAN: 1, DIV: 1
};
var ALLOWED_ATTRS = {
  A: { href: 1, title: 1 },
  SPAN: { class: 1 },
  DIV: { class: 1 }
};

function sanitizeBioHtml(html) {
  // 用正则做"结构树"不可靠，但 Workers 没有 DOM，只能自己解析。
  // 这里的策略：逐标签扫描，白名单内的保留，白名单外的整段剥掉（含内容）。
  // 属性只保留白名单内的，其余全部丢弃。
  var out = '';
  var i = 0;
  var len = html.length;

  while (i < len) {
    var lt = html.indexOf('<', i);
    if (lt === -1) { out += html.slice(i); break; }
    out += html.slice(i, lt);

    // 注释
    if (html.slice(lt, lt + 4) === '<!--') {
      var end = html.indexOf('-->', lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }

    var gt = html.indexOf('>', lt);
    if (gt === -1) { out += html.slice(lt); break; }

    var rawTag = html.slice(lt + 1, gt);
    var isClosing = rawTag.charAt(0) === '/';
    var selfClose = rawTag.charAt(rawTag.length - 1) === '/';
    var nameMatch = rawTag.replace(/^\//, '').match(/^([a-zA-Z][a-zA-Z0-9]*)/);

    if (!nameMatch) { out += '&lt;' + rawTag + '&gt;'; i = gt + 1; continue; }

    var tagName = nameMatch[1].toUpperCase();

    if (!ALLOWED_TAGS[tagName]) {
      // 白名单外：起始标签 + 其内容 + 结束标签一起丢掉
      if (!isClosing && !selfClose) {
        var closeRe = new RegExp('</' + tagName + '\\s*>', 'i');
        var closeMatch = closeRe.exec(html.slice(gt + 1));
        if (closeMatch) {
          i = gt + 1 + closeMatch.index + closeMatch[0].length;
        } else {
          i = gt + 1; // 没有闭合标签，只丢起始标签
        }
      } else {
        i = gt + 1;
      }
      continue;
    }

    // 白名单内标签：只保留白名单属性
    if (isClosing) {
      out += '</' + tagName.toLowerCase() + '>';
      i = gt + 1;
      continue;
    }

    var attrsAllowed = ALLOWED_ATTRS[tagName] || {};
    var attrPart = rawTag.slice(nameMatch[1].length);
    var keptAttrs = [];

    // 用简单的 attr 正则逐个提取
    var attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
    var m;
    while ((m = attrRe.exec(attrPart)) !== null) {
      var attrName = m[1].toLowerCase();
      var attrVal = (m[2] != null ? m[2] : (m[3] != null ? m[3] : (m[4] || '')));
      if (!attrsAllowed[attrName]) continue;
      // href 只允许 http/https/相对路径
      if (attrName === 'href' && !/^(https?:|\/|#|\.)/i.test(attrVal)) continue;
      keptAttrs.push(attrName + '="' + attrVal.replace(/"/g, '&quot;') + '"');
    }

    out += '<' + tagName.toLowerCase() + (keptAttrs.length ? ' ' + keptAttrs.join(' ') : '') + '>';
    i = gt + 1;
  }

  return out;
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