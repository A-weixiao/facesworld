// ==============================================================
// functions/_lib/util.js
// 服务端公共工具函数
// ==============================================================

// 转义 HTML 文本（用于把用户输入放进 HTML 页面时）
export function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c];
  });
}

// 转义 HTML 属性值
export function escapeAttr(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

// 去除 HTML 标签，保留纯文本
export function stripHtml(html) {
  return String(html || '').replace(/<[^>]*>/g, '');
}