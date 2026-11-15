// 自定义颜色主题 —— 恢复阶段（必须在 <head> 内同步执行）
//
// 为什么单独拆一个文件：
//   样式注入必须早于首次绘制，否则页面先按默认配色画一遍、再被覆盖，
//   视觉上就是"闪一下"。boot.js 在 <body> 末尾才加载，来不及。
//   所以这里只做"读 localStorage → 立刻写样式"这一件事，
//   放在 <head> 内、紧跟 theme-init.js 之后执行。
//
// 色值从哪来：
//   此时 common.css 可能还没解析完，getComputedStyle 取不到自定义属性。
//   因此这里内置一份灰度表（与 common.css 的 dark / light 两套变量值
//   一一对应），按当前主题选表。custom-color.js 在运行时则用
//   getComputedStyle，那边读的是实际计算值，两者结果一致。
//
// 依赖：theme-init.js 已设好 <html data-theme>

(function M10_customColorEarly() {
  'use strict';

  const STYLE_ID = 'fw-custom-color-style';
  const STORAGE_KEY = 'fw-custom-accent';

  // dark 主题下各颜色变量的亮度（%）。由 common.css 的十六进制灰度换算而来。
  const DARK_LUMA = {
    '--tab-active-bg': 14,
    '--bg-body': 4,
    '--bg-wrapper': 8,
    '--bg-content': 8,
    '--bg-sidebar': 7,
    '--bg-nav': 10,
    '--bg-card': 10,
    '--text-primary': 83,
    '--text-secondary': 75,
    '--text-muted': 53,
    '--text-link': 69,
    '--text-link-hover': 88,
    '--text-placeholder': 47,
    '--border-main': 23,
    '--border-light': 16,
    '--border-dashed': 27,
    '--border-dotted': 20,
    '--border-hover': 48,
    '--link-hover-border': 40,
    '--toggle-bg': 16,
    '--toggle-color': 83,
    '--toggle-hover-bg': 23,
    '--nav-hover-bg': 18,
    '--nav-active-bg': 23,
    '--switch-bg': 10,
    '--switch-border': 23,
    '--switch-option-active-bg': 24,
    '--switch-option-color': 47,
    '--switch-option-active-color': 88,
    '--switch-option-hover-bg': 18,
    '--modal-bg': 8,
    '--modal-border': 23,
    '--modal-text': 75,
    '--modal-title': 83,
    '--modal-btn-bg': 10,
    '--modal-btn-hover': 18,
    '--modal-btn-border': 23,
    '--modal-btn-text': 69,
    '--modal-btn-hover-text': 88,
  };

  // light 主题下对应的亮度（%）。
  const LIGHT_LUMA = {
    '--tab-active-bg': 76,
    '--bg-body': 91,
    '--bg-wrapper': 82,
    '--bg-content': 82,
    '--bg-sidebar': 86,
    '--bg-nav': 75,
    '--bg-card': 85,
    '--text-primary': 13,
    '--text-secondary': 20,
    '--text-muted': 33,
    '--text-link': 27,
    '--text-link-hover': 10,
    '--text-placeholder': 29,
    '--border-main': 53,
    '--border-light': 67,
    '--border-dashed': 58,
    '--border-dotted': 60,
    '--border-hover': 44,
    '--link-hover-border': 33,
    '--toggle-bg': 82,
    '--toggle-color': 20,
    '--toggle-hover-bg': 75,
    '--nav-hover-bg': 69,
    '--nav-active-bg': 63,
    '--switch-bg': 85,
    '--switch-border': 73,
    '--switch-option-active-bg': 72,
    '--switch-option-color': 53,
    '--switch-option-active-color': 13,
    '--switch-option-hover-bg': 78,
    '--modal-bg': 86,
    '--modal-border': 67,
    '--modal-text': 20,
    '--modal-title': 13,
    '--modal-btn-bg': 78,
    '--modal-btn-hover': 72,
    '--modal-btn-border': 67,
    '--modal-btn-text': 27,
    '--modal-btn-hover-text': 10,
  };

  function hexToRgb(hex) {
    let h = String(hex || '')
      .trim()
      .replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (!/^[0-9a-f]{6}$/i.test(h)) return null;
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
    };
  }

  function rgbToHsl(r, g, b) {
    r /= 255;
    g /= 255;
    b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (max === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
    }
    return { h: h * 360, s: s * 100, l: l * 100 };
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const obj = JSON.parse(raw);
    if (!obj || !obj.hex || obj.enabled !== true) return;

    const theme = document.documentElement.getAttribute('data-theme') || 'dark';
    // 板式优先：非 dark/light 不叠加
    if (theme !== 'dark' && theme !== 'light') return;

    const base = hexToRgb(obj.hex);
    if (!base) return;
    const target = rgbToHsl(base.r, base.g, base.b);
    const strength = typeof obj.mix === 'number' ? Math.max(0, Math.min(1, obj.mix)) : 0.6;

    const table = theme === 'light' ? LIGHT_LUMA : DARK_LUMA;
    const lines = [':root {'];
    Object.keys(table).forEach(function (name) {
      const l = table[name];
      const s = target.s * strength * (l > 2 && l < 98 ? 1 : 0);
      if (s < 0.5) return;
      lines.push(
        '  ' + name + ': hsl(' + Math.round(target.h) + ',' + Math.round(s) + '%,' + l + '%);',
      );
    });
    lines.push('}');

    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = lines.join('\n');
    (document.head || document.documentElement).appendChild(style);
  } catch (e) {
    // 静默：恢复失败不应影响页面渲染
  }
})();
