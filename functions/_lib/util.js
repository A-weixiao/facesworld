// 服务端公共工具

// ============================================================
// 永久封禁哨兵值
//   ban_until 存 8e15（约公元 251322 年）表示永久封禁
//   所有现有的 "ban_until > now" 判定天然兼容，不需要额外检查
//   不要用 Number.MAX_SAFE_INTEGER —— 超出 Date 有效范围（8.64e15）
// ============================================================
export const PERMANENT_BAN_UNTIL = 8000000000000000;

export function isPermanentBan(banUntil) {
  return Number(banUntil) >= PERMANENT_BAN_UNTIL;
}

// 格式化封禁结束时间：永久封禁返回"永久"，否则返回北京时间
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

// JSON 数组序列化：每个元素一行，方便人工 diff
export function formatJsonArray(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return '[]\n';
  return '[\n' +
    arr.map(function(item) { return '  ' + JSON.stringify(item); }).join(',\n') +
    '\n]\n';
}

// 安全 JSON 解析：失败返回 fallback
export function safeJsonParse(s, fallback) {
  if (s == null) return fallback;
  try {
    var v = JSON.parse(s);
    return v == null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

// ============================================================
// 北京时间格式化
// Workers 运行在 UTC，getHours() 返回 UTC 小时 → 用固定 +8 偏移
// 中国自 1991 起无夏令时，UTC+8 固定
// ============================================================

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