// 服务端公共工具

// 永久封禁哨兵值
//
// ban_until 存 8000000000000000（约公元 251322 年）表示永久封禁。该值
// 在 Date 有效范围内（上限 8.64e15），所有现存 "ban_until > now" 判定
// 天然兼容，无需额外检查。不得使用 Number.MAX_SAFE_INTEGER——该值超出
// Date 有效范围，会导致 new Date() 得到 Invalid Date。
export const PERMANENT_BAN_UNTIL = 8000000000000000;

export function isPermanentBan(banUntil) {
  return Number(banUntil) >= PERMANENT_BAN_UNTIL;
}

// 格式化封禁结束时间：永久封禁返回"永久"，否则返回北京时间字符串
export function formatBanUntil(banUntil) {
  if (isPermanentBan(banUntil)) return '永久';
  return formatBeijingDate(Number(banUntil));
}

export function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

// 这里曾有 escapeAttr()，函数体与 esc() 逐字相同。
//
// 前端（js/core.js）早就把两者合并成一个实现，后端没跟上：functions/ 下
// 除定义外 0 处调用 escapeAttr。两个名字做同一件事，容易让人以为"属性转义"
// 与"文本转义"有语义差别 —— 其实这里都是把 5 个 HTML 元字符换掉。
//
// 已删除。需要转义时用 esc()。

export function stripHtml(html) {
  return String(html || '').replace(/<[^>]*>/g, '');
}

/**
 * 把异常收敛成一句可以回给客户端的话。
 *
 * 为什么需要它：端点的 catch 里普遍写 `error: e.message`，而 e 可能是
 * D1 抛出的原生错误，文本形如
 *
 *   D1_ERROR: no such column: style_plugin_id
 *   D1_ERROR: UNIQUE constraint failed: users.username
 *   D1_ERROR: no such table: user_plugins
 *
 * 这些直接把表名、列名、约束名交出去。攻击者只要构造一次触发失败的请求，
 * 就能把 schema 摸清。JSON 解析失败还会带回半截响应体，可能是内部 HTML。
 *
 * 规则：
 *   · 明确的业务错误（端点自己 throw new Error('…')）照常透传 —— 那些
 *     文案本来就是写给用户看的
 *   · 带 D1_ / SQLITE_ / no such / constraint 字样的，一律换成通用文案
 *   · 其余非业务异常也换成通用文案
 *
 * 原始文本不进响应，但也不该丢 —— 调用方负责 logError 记下来。
 */
export function safeErrorText(e) {
  const raw = String((e && e.message) || e || '');

  // 数据库类：文本里一定带着 schema 信息
  if (/D1_|SQLITE_|no such (table|column)|constraint failed|syntax error/i.test(raw)) {
    return '服务器内部错误，请稍后重试';
  }

  // 解析类：可能带回半截响应体
  if (/Unexpected token|is not valid JSON|JSON at position/i.test(raw)) {
    return '服务器返回了无法解析的数据';
  }

  // 网络类
  if (/fetch failed|network|ECONN|ETIMEDOUT|aborted/i.test(raw)) {
    return '连接上游服务失败，请稍后重试';
  }

  // 中文文案视为业务错误，原样透传（端点自己写的提示都是中文）
  if (/[\u4e00-\u9fa5]/.test(raw)) return raw;

  // 纯英文且没命中上面规则的：多半是运行时异常，不直接给用户
  if (/^[A-Za-z]/.test(raw)) return '服务器内部错误，请稍后重试';

  return raw;
}

// JSON 数组序列化：每个元素独立一行，便于人工 diff
export function formatJsonArray(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return '[]\n';
  return (
    '[\n' +
    arr
      .map(function (item) {
        return '  ' + JSON.stringify(item);
      })
      .join(',\n') +
    '\n]\n'
  );
}

// 安全 JSON 解析：失败时返回 fallback
export function safeJsonParse(s, fallback) {
  if (s == null) return fallback;
  try {
    const v = JSON.parse(s);
    return v == null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

// 北京时间格式化
//
// Workers 运行于 UTC，getHours() 返回 UTC 小时，因此统一使用固定 +8
// 偏移。中国自 1991 年起不实行夏令时，UTC+8 恒定。
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatBeijingDate(input) {
  const date = input == null ? new Date() : input instanceof Date ? input : new Date(input);
  const shifted = new Date(date.getTime() + BEIJING_OFFSET_MS);
  return (
    shifted.getUTCFullYear() +
    '-' +
    pad2(shifted.getUTCMonth() + 1) +
    '-' +
    pad2(shifted.getUTCDate()) +
    ' ' +
    pad2(shifted.getUTCHours()) +
    ':' +
    pad2(shifted.getUTCMinutes())
  );
}

export function formatBeijingDay(input) {
  const date = input == null ? new Date() : input instanceof Date ? input : new Date(input);
  const shifted = new Date(date.getTime() + BEIJING_OFFSET_MS);
  return (
    shifted.getUTCFullYear() +
    '-' +
    pad2(shifted.getUTCMonth() + 1) +
    '-' +
    pad2(shifted.getUTCDate())
  );
}

// 路径校验
//
// 子站前缀在此统一维护。新增子站时，仅需在 SUB_SITE_PREFIXES 中
// 追加前缀名，所有调用方自动适配。
//
// 注意：新增子站时还需要在下面两处追加对应配置，否则子站虽可访问，
// 但无法被识别或渲染导航：
//   functions/_middleware.js  的 SUB_SITES
//   js/layout-sites.js        的 window.fwSites
export const SUB_SITE_PREFIXES = ['sandbox', 'download', 'admin', 'other'];

// 构造前缀匹配段。prefixes 为空时返回空串。
// 返回形如 '(?:sandbox\/|download\/)?' 的字符串。
function buildPrefixPattern(prefixes) {
  if (!prefixes || prefixes.length === 0) return '';
  const escaped = prefixes.map(function (p) {
    return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  });
  return '(?:' + escaped.join('\\/|') + '\\/)?';
}

// 正式页面路径：根目录或任一子站前缀下的 .html
//
// 匹配示例：
//   xxx.html           ✓
//   sandbox/xxx.html   ✓
//   download/xxx.html  ✓
//   drafts/xxx.html    ✗（草稿不属于正式页面）
export const PAGE_PATH_RE = new RegExp(
  '^' + buildPrefixPattern(SUB_SITE_PREFIXES) + '[a-zA-Z0-9_\\-\\.]+\\.html?$',
);

export function isValidPagePath(p) {
  if (typeof p !== 'string') return false;
  return PAGE_PATH_RE.test(p);
}

// 根目录页面路径：不含任何子站前缀。
// 用于只对根目录页面生效的场景，如编辑副本创建。
export const ROOT_PAGE_PATH_RE = /^[a-z0-9_\-]+\.html?$/;

export function isValidRootPagePath(p) {
  if (typeof p !== 'string') return false;
  return ROOT_PAGE_PATH_RE.test(p);
}

// 评论路径：正式页面路径 + 草稿路径
//
// 评论可挂在正式页面（含子站）或草稿上，因此判定范围比
// isValidPagePath 更宽。
export const COMMENT_PATH_RE = new RegExp(
  '^' + buildPrefixPattern(['drafts'].concat(SUB_SITE_PREFIXES)) + '[a-zA-Z0-9_\\-\\.]+\\.html?$',
);

export function isValidCommentPath(p) {
  if (typeof p !== 'string') return false;
  return COMMENT_PATH_RE.test(p);
}

// 草稿路径：drafts/ 下的普通草稿、板式样式、板式展示页。
// 允许的形态：
//   drafts/xxx.html
//   drafts/xxx.css           板式样式本体（作者直接编辑的文件）
//   drafts/theme_xxx.html    板式展示页
//   drafts/xxx_edit_xxxx.html (系统生成)
// 注意：允许下划线 _ 是为了让系统生成的 _edit_ 后缀通过校验。
// 用户手动创建草稿时，在 drafts.js 中会单独拦截下划线。
export const DRAFT_PATH_RE = /^drafts\/(?:theme_)?[a-z0-9_\-]+(?:\.css|\.html)$/;

export function isValidDraftPath(p) {
  if (typeof p !== 'string') return false;
  return DRAFT_PATH_RE.test(p);
}

// 编辑副本路径判断
//
// 编辑副本用于临时改动，评论与评分应在原页面进行。
export function isEditCopyPath(p) {
  if (typeof p !== 'string') return false;
  return /^drafts\/.+?_edit_[a-z0-9]+\.html$/i.test(p);
}

// 迭代页（-partN）归一到主页面路径。
//
// 用途：让 xxx-part1 / xxx-part2 … 与 xxx 共用同一份评论、评分。
//
// 约定：xxx-part1.html → xxx.html。与前端 page-actions.js 的
// detectIteration() 用的是同一套正则，两边必须保持一致。
//
// 为什么在读取时就归一，而不是把评论写进同一个 path：
//   - 已有数据不动，历史评论自动归到主页面
//   - 不需要数据迁移
//   - 主页面被删时，-part 页的评论也一并失效，符合直觉
//
// 注意：只归一 .html 结尾的路径。-part 页本身就是正式页面，
// 不接受 .md。
export function canonicalPagePath(p) {
  if (typeof p !== 'string') return p;
  const s = p.trim();
  if (!s) return s;

  // 保留前导斜杠状态，便于调用方直接用
  const hasSlash = s.charAt(0) === '/';
  const body = hasSlash ? s.slice(1) : s;

  const m = body.match(/^(.*?)-part\d+\.html?$/i);
  if (!m) return s;

  const canonical = m[1] + '.html';
  return hasSlash ? '/' + canonical : canonical;
}

// 判断路径是否为迭代页（xxx-partN.html）。
// 与 canonicalPagePath() 用同一套正则，保证判定与归一始终一致。
export function isIterationPath(p) {
  if (typeof p !== 'string') return false;
  return /^(?:.*?)-part\d+\.html?$/i.test(p.trim());
}

// 取迭代页的 base（不含 -partN 与扩展名）。
//   regions-part1.html → regions
//   entity-1-part3.html → entity-1
//   非迭代页 → null
export function iterationBase(p) {
  if (typeof p !== 'string') return null;
  const s = p.trim().replace(/^\/+/, '');
  const m = s.match(/^(.*?)-part\d+\.html?$/i);
  return m ? m[1] : null;
}

// 是否位于 sandbox/ 目录下
export function isSandboxPath(p) {
  if (typeof p !== 'string') return false;
  return p.indexOf('sandbox/') === 0;
}

/**
 * 把 HTML 转成可搜索的纯文本。
 *
 * 用于全文搜索索引：去标签、去脚本样式，块级标签转空格避免段落粘连，
 * 压缩空白。中文标点不剔除——trigram 分词下它们只是普通字符。
 */
export function htmlToSearchText(html) {
  let s = String(html || '');

  // 整块丢弃：这些内容不该被搜索到
  s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ');
  s = s.replace(/<style[\s\S]*?<\/style>/gi, ' ');
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');

  // 块级标签转成空格，避免相邻段落粘连成一个词
  s = s.replace(/<\/?(?:p|div|br|li|tr|td|th|h[1-6]|section|article|blockquote)\b[^>]*>/gi, ' ');

  // 其余标签直接去掉
  s = s.replace(/<[^>]+>/g, ' ');

  // 常见 HTML 实体
  s = s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");

  // 压缩空白
  s = s.replace(/\s+/g, ' ').trim();

  return s;
}
