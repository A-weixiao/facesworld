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
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

export function escapeAttr(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

export function stripHtml(html) {
  return String(html || '').replace(/<[^>]*>/g, '');
}

// JSON 数组序列化：每个元素独立一行，便于人工 diff
export function formatJsonArray(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return '[]\n';
  return '[\n' +
    arr.map(function(item) { return '  ' + JSON.stringify(item); }).join(',\n') +
    '\n]\n';
}

// 安全 JSON 解析：失败时返回 fallback
export function safeJsonParse(s, fallback) {
  if (s == null) return fallback;
  try {
    var v = JSON.parse(s);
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
  const date = input == null
    ? new Date()
    : (input instanceof Date ? input : new Date(input));
  const shifted = new Date(date.getTime() + BEIJING_OFFSET_MS);
  return shifted.getUTCFullYear() +
    '-' + pad2(shifted.getUTCMonth() + 1) +
    '-' + pad2(shifted.getUTCDate()) +
    ' ' + pad2(shifted.getUTCHours()) +
    ':' + pad2(shifted.getUTCMinutes());
}

export function formatBeijingDay(input) {
  const date = input == null
    ? new Date()
    : (input instanceof Date ? input : new Date(input));
  const shifted = new Date(date.getTime() + BEIJING_OFFSET_MS);
  return shifted.getUTCFullYear() +
    '-' + pad2(shifted.getUTCMonth() + 1) +
    '-' + pad2(shifted.getUTCDate());
}