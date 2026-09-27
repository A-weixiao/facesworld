// 北京时间格式化
// Workers 运行在 UTC，getHours() 返回 UTC 小时 → 本模块用固定 +8 偏移
// 只用于展示字符串；时间戳比较用 Date.now()
// 中国自 1991 起无夏令时，UTC+8 固定

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

function pad(n) {
  return String(n).padStart(2, '0');
}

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

export function formatBeijingDay(input) {
  const date = input == null
    ? new Date()
    : (input instanceof Date ? input : new Date(input));
  const shifted = new Date(date.getTime() + BEIJING_OFFSET_MS);

  return shifted.getUTCFullYear() +
    '-' + pad(shifted.getUTCMonth() + 1) +
    '-' + pad(shifted.getUTCDate());
}