// ==============================================================
// functions/_lib/datetime.js
// 面向用户显示的时间格式化
//
//  Cloudflare Workers 运行在 UTC 时区。new Date().getHours()
//  返回的是 UTC 小时，比北京时间晚 8 小时。
//
//  本模块提供北京时间格式化函数，仅用于"展示给用户看的时间字符串"。
//  用于逻辑比较的时间戳（Date.now()、session 过期）不要用它。
//
//  中国自 1991 年起不再使用夏令时，UTC+8 是固定偏移。
// ==============================================================

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

function pad(n) {
  return String(n).padStart(2, '0');
}

/**
 * 格式化为北京时间字符串 "YYYY-MM-DD HH:MM"
 * @param {Date|number} [input] 默认当前时间
 */
export function formatBeijingDate(input) {
  const date = input == null
    ? new Date()
    : (input instanceof Date ? input : new Date(input));
  const shifted = new Date(date.getTime() + BEIJING_OFFSET_MS);

  return shifted.getUTCFullYear() +
    '-' + pad(shifted.getUTCMonth() + 1) +
    '-' + pad(shifted.getUTCDate()) +
    ' ' + pad(shifted.getUTCHours()) +
    ':' + pad(shifted.getUTCMinutes());
}

/**
 * 格式化为北京时间日期 "YYYY-MM-DD"
 */
export function formatBeijingDay(input) {
  const date = input == null
    ? new Date()
    : (input instanceof Date ? input : new Date(input));
  const shifted = new Date(date.getTime() + BEIJING_OFFSET_MS);

  return shifted.getUTCFullYear() +
    '-' + pad(shifted.getUTCMonth() + 1) +
    '-' + pad(shifted.getUTCDate());
}