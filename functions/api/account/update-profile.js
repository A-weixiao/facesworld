// POST /api/account/update-profile  { bio?, bio_css?, avatar? }
// 权限：登录用户
//
//   bio     已转换为 HTML（<p>…</p>）的简介正文
//   bio_css 仅作用于 .user-bio 内的自定义 CSS
//   avatar  data:image/xxx;base64,... 格式的头像
//
// 普通用户的 HTML 与 CSS 经过白名单过滤。站长、管理员、被信任用户
// 跳过过滤。

import { requireLogin } from '../../_lib/auth.js';
import { json, readJsonBody } from '../../_lib/http.js';
import { safeErrorText } from '../../_lib/util.js';
import { getInstallationToken, getFileMeta, putBinaryFile, deleteFile } from '../../_lib/github.js';

const ALLOWED_EXT = { png: 'png', jpeg: 'jpg', jpg: 'jpg', gif: 'gif', webp: 'webp' };
const MAX_AVATAR_BYTES = 200 * 1024;
const MAX_BIO_LENGTH = 20000;
const MAX_CSS_LENGTH = 20000;

// HTML 白名单：p / br / b / i / u / s / strong / em，全部不允许属性。
// 白名单外的标签整体转义为字面文本，使用户能看到自己写了什么。
// 采用逐字符状态机，不依赖正则回溯。
const ALLOWED_BIO_TAGS = { p: 1, br: 1, b: 1, i: 1, u: 1, s: 1, strong: 1, em: 1 };
const VOID_BIO_TAGS = { br: 1 };

function escBioText(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function sanitizeBioHtml(html) {
  const src = String(html == null ? '' : html);
  let out = '';
  let i = 0;
  const len = src.length;

  while (i < len) {
    const lt = src.indexOf('<', i);

    if (lt === -1) {
      out += escBioText(src.slice(i));
      break;
    }

    out += escBioText(src.slice(i, lt));

    // HTML 注释整段丢弃
    if (src.slice(lt, lt + 4) === '<!--') {
      const commentEnd = src.indexOf('-->', lt + 4);
      if (commentEnd === -1) {
        out += escBioText(src.slice(lt));
        break;
      }
      i = commentEnd + 3;
      continue;
    }

    const gt = src.indexOf('>', lt);
    if (gt === -1) {
      out += escBioText(src.slice(lt));
      break;
    }

    const raw = src.slice(lt + 1, gt);
    const isClose = raw.charAt(0) === '/';
    let body = isClose ? raw.slice(1) : raw;
    body = body.replace(/\/\s*$/, '').trim();

    const nameMatch = body.match(/^([a-zA-Z][a-zA-Z0-9]*)/);
    if (!nameMatch) {
      out += escBioText(src.slice(lt, gt + 1));
      i = gt + 1;
      continue;
    }

    // 标签名之后仍有内容，说明带有属性。属性一律不允许，整段转义。
    const rest = body.slice(nameMatch[1].length);
    if (rest.length > 0) {
      out += escBioText(src.slice(lt, gt + 1));
      i = gt + 1;
      continue;
    }

    const lower = nameMatch[1].toLowerCase();

    if (!ALLOWED_BIO_TAGS[lower]) {
      out += escBioText(src.slice(lt, gt + 1));
      i = gt + 1;
      continue;
    }

    if (isClose) {
      // br 为自闭合标签，用户写入 </br> 时按普通文本处理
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

// CSS 白名单：仅允许单层选择器 .user-bio { ... }。
// 不支持后代选择器，包含后代选择器的整段丢弃。
// 属性名与值均须在白名单内，否则该声明整体丢弃。
//
// 使用无原型对象，从根源上杜绝 constructor / __proto__ / toString
// 等键被用作属性名。
const ALLOWED_CSS_PROPS = Object.assign(Object.create(null), {
  color: /^(#[0-9a-f]{3,8}|rgba?\([\d,.\s%]+\)|hsla?\([\d,.\s%]+\)|[a-z]+)$/i,
  'font-size': /^[\d.]+(px|em|rem|%|pt)$|^[a-z]+$/i,
  'font-weight': /^(normal|bold|bolder|lighter|[1-9]00)$/i,
  'font-style': /^(normal|italic|oblique)$/i,
  'font-family': /^[a-z0-9\s,\-_.'"]+$/i,
  'line-height': /^[\d.]+(px|em|rem|%)?$|^(normal)$/i,
  'letter-spacing': /^-?[\d.]+(px|em|rem)$|^(normal)$/i,
  'text-align': /^(left|right|center|justify)$/i,
  'text-decoration': /^(none|underline|line-through|overline)$/i,
  'text-transform': /^(none|uppercase|lowercase|capitalize)$/i,
  'background-color': /^(#[0-9a-f]{3,8}|rgba?\([\d,.\s%]+\)|hsla?\([\d,.\s%]+\)|[a-z]+)$/i,
});

function sanitizeBioCss(css) {
  const src = String(css == null ? '' : css);
  const out = [];
  const re = /\.user-bio\s*\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const decls = m[1].split(';');
    decls.forEach(function (d) {
      const idx = d.indexOf(':');
      if (idx === -1) return;
      const prop = d.slice(0, idx).trim().toLowerCase();
      const val = d.slice(idx + 1).trim();

      // 防止原型链击穿：仅查自有属性
      if (!Object.prototype.hasOwnProperty.call(ALLOWED_CSS_PROPS, prop)) return;

      const pattern = ALLOWED_CSS_PROPS[prop];
      if (!(pattern instanceof RegExp)) return;
      if (!pattern.test(val)) return;

      // 拦截可"逃出 style 上下文"的字符：
      //   ; { } 声明分隔，\ 转义，< > 构造 </style>，
      //   & HTML 实体，/* */ CSS 注释可能藏 token。
      // 引号 " 与 ' 用于包裹含空格的字体名（如 'Courier New'），
      // 对 font-family 合法，单独处理。
      if (prop === 'font-family') {
        const dq = (val.match(/"/g) || []).length;
        const sq = (val.match(/'/g) || []).length;
        if (dq % 2 !== 0 || sq % 2 !== 0) return;
        if (dq > 0 && sq > 0) return;
      } else {
        if (/[;{}\\"'<>&]/.test(val)) return;
      }

      if (val.indexOf('/*') !== -1 || val.indexOf('*/') !== -1) return;
      out.push(prop + ': ' + val);
    });
  }
  return out.length ? '.user-bio { ' + out.join('; ') + '; }' : '';
}

export async function onRequest(context) {
  const { request, env } = context;

  const r = await requireLogin(request, env);
  if (r.error) return r.error;
  const user = r.user;

  // 站长、管理员、被信任用户跳过 HTML / CSS 过滤
  const trustRow = await env.DB.prepare(
    'SELECT is_owner, is_admin, trusted FROM users WHERE id = ?',
  )
    .bind(user.id)
    .first();
  const trusted = !!(trustRow && (trustRow.is_owner || trustRow.is_admin || trustRow.trusted));

  const b = await readJsonBody(request);
  if (b.error) return b.error;
  const body = b.body;

  const hasBio = typeof body.bio === 'string';
  const hasCss = typeof body.bio_css === 'string';
  const hasAvatar = typeof body.avatar === 'string';

  if (!hasBio && !hasCss && !hasAvatar) {
    return json({ error: '没有任何要更新的内容' }, 400);
  }

  // 封禁 / 禁言期间的细分限制。
  //
  // 简介与简介 CSS 是公开展示的内容，被封禁者不应还能修改；头像只是
  // 账号自己的视觉标识，不涉及向他人发布内容，仍然允许更换——否则
  // 一个被封禁的用户连头像都不能换，惩罚过宽。
  //
  // 该端点已从 _middleware 的 ACCOUNT_PATHS 移出，所以能走到这里说明
  // 中间件没有拦；这里再用同一套判定做二次校验。
  if (user.banned || user.muted) {
    if (hasBio || hasCss) {
      return json(
        {
          error: user.banned
            ? '你的账号已被封禁，暂时无法修改个人简介'
            : '你已被禁言，暂时无法修改个人简介',
        },
        403,
      );
    }
    // 仅头像时继续往下走
  }

  let newBio = null;
  if (hasBio) {
    newBio = body.bio.trim();
    if (newBio.length > MAX_BIO_LENGTH) {
      return json({ error: '个人简介不能超过 ' + MAX_BIO_LENGTH + ' 字符' }, 400);
    }
    if (!trusted) newBio = sanitizeBioHtml(newBio);
  }

  let newCss = null;
  if (hasCss) {
    newCss = body.bio_css.trim();
    if (newCss.length > MAX_CSS_LENGTH) {
      return json({ error: 'CSS 不能超过 ' + MAX_CSS_LENGTH + ' 字符' }, 400);
    }
    if (!trusted) newCss = sanitizeBioCss(newCss);
  }

  let avatarExt = null;
  let avatarBase64 = null;
  if (hasAvatar) {
    const m = body.avatar.match(/^data:image\/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return json({ error: '头像格式不支持' }, 400);
    avatarExt = ALLOWED_EXT[m[1]];
    avatarBase64 = m[2];

    const approxBytes = Math.floor((avatarBase64.length * 3) / 4);
    if (approxBytes > MAX_AVATAR_BYTES) {
      return json(
        { error: '头像不能超过 200KB（当前约 ' + Math.round(approxBytes / 1024) + 'KB）' },
        400,
      );
    }
  }

  try {
    let newAvatarUrl = null;

    if (avatarBase64) {
      const token = await getInstallationToken(env);

      // 查询当前头像。扩展名变化时需删除旧文件。
      const currentRow = await env.DB.prepare('SELECT avatar_url FROM users WHERE id = ?')
        .bind(user.id)
        .first();
      let oldAvatarClean = null;
      if (currentRow && currentRow.avatar_url) {
        const oldClean = String(currentRow.avatar_url).replace(/^\//, '').split('?')[0];
        if (/^avatars\/user-\d+\.(png|jpe?g|gif|webp)$/i.test(oldClean)) {
          oldAvatarClean = oldClean;
        }
      }

      const filePath = 'avatars/user-' + user.id + '.' + avatarExt;

      // 扩展名相同时覆盖（需 sha），不同时新建
      let sha = null;
      if (oldAvatarClean === filePath) {
        const existing = await getFileMeta(token, filePath);
        sha = existing ? existing.sha : null;
      }

      await putBinaryFile(token, filePath, avatarBase64, 'Update avatar for ' + user.username, sha);

      if (oldAvatarClean && oldAvatarClean !== filePath) {
        try {
          const oldMeta = await getFileMeta(token, oldAvatarClean);
          if (oldMeta) {
            await deleteFile(
              token,
              oldAvatarClean,
              'Remove old avatar for ' + user.username,
              oldMeta.sha,
            );
          }
        } catch (e) {
          // 旧文件删除失败不阻断主流程
          console.warn('[update-profile] 删旧头像失败:', e.message);
        }
      }

      newAvatarUrl = '/' + filePath;
    }

    const sets = [];
    const vals = [];
    if (newBio !== null) {
      sets.push('bio = ?');
      vals.push(newBio);
    }
    if (newCss !== null) {
      sets.push('bio_css = ?');
      vals.push(newCss);
    }
    if (newAvatarUrl !== null) {
      sets.push('avatar_url = ?');
      vals.push(newAvatarUrl);
    }
    vals.push(user.id);

    const stmt = env.DB.prepare('UPDATE users SET ' + sets.join(', ') + ' WHERE id = ?');
    await stmt.bind(...vals).run();

    return json({ success: true, bio: newBio, bio_css: newCss, avatar_url: newAvatarUrl });
  } catch (e) {
    return json({ error: safeErrorText(e) }, 500);
  }
}

// 说明：本端点只有 POST 语义，但路由入口用 onRequest。
// 本站在当前部署形态下只注册 onRequest / onRequestGet 路由，
// 仅导出 onRequestPost 的端点会 404（实测）。
// 因此入口直接命名为 onRequest，避免多一层转发——转发会导致
// 请求体在进入处理器前就不可读（实测 request.json() 抛错）。
