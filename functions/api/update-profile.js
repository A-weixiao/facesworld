// ==============================================================
// functions/api/update-profile.js
// POST /api/update-profile   body: { bio?, bio_css?, avatar? }
//   bio     — 已转成 HTML（<p>…</p>）的简介正文
//   bio_css — 用户自定义 CSS（只作用于 .user-bio 内）
//   avatar  — data:image/png;base64,...
// ==============================================================

import { getUserFromRequest, json } from '../_lib/auth.js';
import {
  getInstallationToken, getFileMeta, putBinaryFile, deleteFile
} from '../_lib/github.js';

const ALLOWED_EXT = { png: 'png', jpeg: 'jpg', jpg: 'jpg', gif: 'gif', webp: 'webp' };
const MAX_AVATAR_BYTES = 200 * 1024;
const MAX_BIO_LENGTH = 20000;
const MAX_CSS_LENGTH = 20000;

// ---------- HTML 白名单过滤（极简版） ----------
// 白名单：p / br / b / i / u / s / strong / em，全部不允许属性。
// 白名单外的标签：整体转义为字面文本，用户能看到自己写了什么。
// 扫描器：逐字符状态机，不依赖正则回溯，不接受任何嵌套猜测。
var ALLOWED_BIO_TAGS = { p: 1, br: 1, b: 1, i: 1, u: 1, s: 1, strong: 1, em: 1 };
var VOID_BIO_TAGS = { br: 1 };

function escBioText(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function sanitizeBioHtml(html) {
  var src = String(html == null ? '' : html);
  var out = '';
  var i = 0;
  var len = src.length;

  while (i < len) {
    var lt = src.indexOf('<', i);

    // 没有更多 < 了：剩余文本转义
    if (lt === -1) {
      out += escBioText(src.slice(i));
      break;
    }

    // < 之前的文本转义
    out += escBioText(src.slice(i, lt));

    // HTML 注释：整段丢弃
    if (src.slice(lt, lt + 4) === '<!--') {
      var commentEnd = src.indexOf('-->', lt + 4);
      if (commentEnd === -1) {
        // 没闭合，剩下全部转义
        out += escBioText(src.slice(lt));
        break;
      }
      i = commentEnd + 3;
      continue;
    }

    // 找 > 
    var gt = src.indexOf('>', lt);
    if (gt === -1) {
      // 没有闭合的 <，把剩下的都当文本
      out += escBioText(src.slice(lt));
      break;
    }

    // 解析 <...> 里的内容
    var raw = src.slice(lt + 1, gt);
    var isClose = raw.charAt(0) === '/';
    var body = isClose ? raw.slice(1) : raw;
    // 去掉尾部空格和可选的 /
    body = body.replace(/\/\s*$/, '').trim();

    // 标签名：只取开头的字母数字
    var nameMatch = body.match(/^([a-zA-Z][a-zA-Z0-9]*)/);
    if (!nameMatch) {
      // 不是合法标签名 —— 当纯文本
      out += escBioText(src.slice(lt, gt + 1));
      i = gt + 1;
      continue;
    }

    // body 里标签名之后还有内容，说明有属性 → 只要属性存在就整段转义
    // （我们不允许任何属性）
    var rest = body.slice(nameMatch[1].length);
    if (rest.length > 0) {
      out += escBioText(src.slice(lt, gt + 1));
      i = gt + 1;
      continue;
    }

    var lower = nameMatch[1].toLowerCase();

    if (!ALLOWED_BIO_TAGS[lower]) {
      // 白名单外 —— 整体转义
      out += escBioText(src.slice(lt, gt + 1));
      i = gt + 1;
      continue;
    }

    // 白名单内 —— 规范化输出
    if (isClose) {
      // <br> 没有闭合标签，用户写 </br> 就当普通文本
      if (VOID_BIO_TAGS[lower]) {
        out += escBioText(src.slice(lt, gt + 1));
      } else {
        out += '</' + lower + '>';
      }
    } else {
      if (VOID_BIO_TAGS[lower]) {
        out += '<' + lower + ' />';
      } else {
        out += '<' + lower + '>';
      }
    }
    i = gt + 1;
  }

  return out;
}

// ---------- CSS 白名单过滤 ----------
// 只允许单层选择器 .user-bio { ... }。
// 不支持后代选择器（如 .user-bio a { ... }），会整段丢弃。
// 只允许：color / font-* / text-* / line-height / letter-spacing 等，
// 属性名 + 值都必须在白名单内，否则该声明整体丢弃。
// 用无原型对象，从根上杜绝 constructor / __proto__ / toString 等键
var ALLOWED_CSS_PROPS = Object.assign(Object.create(null), {
  'color': /^(#[0-9a-f]{3,8}|rgba?\([\d,.\s%]+\)|hsla?\([\d,.\s%]+\)|[a-z]+)$/i,
  'font-size': /^[\d.]+(px|em|rem|%|pt)$|^[a-z]+$/i,
  'font-weight': /^(normal|bold|bolder|lighter|[1-9]00)$/i,
  'font-style': /^(normal|italic|oblique)$/i,
  'font-family': /^[a-z0-9\s,\-]+$/i,
  'line-height': /^[\d.]+(px|em|rem|%)?$|^(normal)$/i,
  'letter-spacing': /^-?[\d.]+(px|em|rem)$|^(normal)$/i,
  'text-align': /^(left|right|center|justify)$/i,
  'text-decoration': /^(none|underline|line-through|overline)$/i,
  'text-transform': /^(none|uppercase|lowercase|capitalize)$/i,
  'background-color': /^(#[0-9a-f]{3,8}|rgba?\([\d,.\s%]+\)|hsla?\([\d,.\s%]+\)|[a-z]+)$/i
});

function sanitizeBioCss(css) {
  var src = String(css == null ? '' : css);
  // 先切块（.user-bio { ... }），只保留 .user-bio 选择器下的声明
  var out = [];
  var re = /\.user-bio\s*\{([^}]*)\}/g;
  var m;
  while ((m = re.exec(src)) !== null) {
    var decls = m[1].split(';');
    decls.forEach(function(d) {
      var idx = d.indexOf(':');
      if (idx === -1) return;
      var prop = d.slice(0, idx).trim().toLowerCase();
      var val  = d.slice(idx + 1).trim();

      //  防原型链击穿：只查自有属性
      if (!Object.prototype.hasOwnProperty.call(ALLOWED_CSS_PROPS, prop)) return;

      var pattern = ALLOWED_CSS_PROPS[prop];
      if (!(pattern instanceof RegExp)) return;
      if (!pattern.test(val)) return;
      //  挡所有能"逃出 style 上下文"的字符
      //    · ; { }   —— 声明分隔符
      //    · \       —— 转义
      //    · < >     —— 能构造 </style> 关闭标签
      //    · " '     —— 属性值逃逸
      //    · &       —— HTML 实体
      //    · /* */   —— CSS 注释（可能用于藏 token）
      if (/[;{}\\"'<>&]/.test(val)) return;
      if (val.indexOf('/*') !== -1 || val.indexOf('*/') !== -1) return;
      out.push(prop + ': ' + val);
    });
  }
  return out.length ? '.user-bio { ' + out.join('; ') + '; }' : '';
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await getUserFromRequest(request, env);
  if (!user) return json({ error: '请先登录' }, 401);

  //  站长 / 管理员 / 被信任用户 → 跳过 bio HTML / CSS 过滤
  const trustRow = await env.DB.prepare(
    'SELECT is_owner, is_admin, trusted FROM users WHERE id = ?'
  ).bind(user.id).first();
  const trusted = !!(trustRow && (trustRow.is_owner || trustRow.is_admin || trustRow.trusted));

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
    if (!trusted) newBio = sanitizeBioHtml(newBio);
  }

  // ---- bio_css ----
  let newCss = null;
  if (hasCss) {
    newCss = body.bio_css.trim();
    if (newCss.length > MAX_CSS_LENGTH) {
      return json({ error: 'CSS 不能超过 ' + MAX_CSS_LENGTH + ' 字符' }, 400);
    }
    if (!trusted) newCss = sanitizeBioCss(newCss);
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
      //  用 userId 而不是 username
      const token = await getInstallationToken(env);

      //  先查用户当前头像，如果是不同扩展名，稍后删除旧文件
      const currentRow = await env.DB.prepare(
        'SELECT avatar_url FROM users WHERE id = ?'
      ).bind(user.id).first();
      var oldAvatarClean = null;
      if (currentRow && currentRow.avatar_url) {
        var oldClean = String(currentRow.avatar_url)
          .replace(/^\//, '').split('?')[0];
        if (/^avatars\/user-\d+\.(png|jpe?g|gif|webp)$/i.test(oldClean)) {
          oldAvatarClean = oldClean;
        }
      }

      const filePath = 'avatars/user-' + user.id + '.' + avatarExt;

      //  扩展名不同 → 新文件是新建（无 sha）；相同 → 覆盖
      var sha = null;
      if (oldAvatarClean === filePath) {
        const existing = await getFileMeta(token, filePath);
        sha = existing ? existing.sha : null;
      }

      await putBinaryFile(
        token,
        filePath,
        avatarBase64,
        'Update avatar for ' + user.username,
        sha
      );

      //  删旧文件（如果扩展名变了）
      if (oldAvatarClean && oldAvatarClean !== filePath) {
        try {
          const oldMeta = await getFileMeta(token, oldAvatarClean);
          if (oldMeta) {
            await deleteFile(
              token,
              oldAvatarClean,
              'Remove old avatar for ' + user.username,
              oldMeta.sha
            );
          }
        } catch (e) {
          //  旧文件删除失败不阻断主流程
          console.warn('[update-profile] 删旧头像失败:', e.message);
        }
      }

      newAvatarUrl = '/' + filePath;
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