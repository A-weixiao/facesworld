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