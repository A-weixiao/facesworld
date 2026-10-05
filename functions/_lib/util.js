// 服务端公共工具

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