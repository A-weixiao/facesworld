// 自定义颜色主题 [实验性]
//
// 原理：现有两套主题（dark / light）的所有颜色变量都是纯灰度值，
// 彼此只差亮度。因此只要保留每个变量原有的亮度，把它的色相与饱和度
// 换成用户选择的颜色，就能得到一整套色调统一、层次不变的配色。
//
// 做法：
//   1. 从 CSS 里读出每个变量在当前主题下的灰度值
//   2. 灰度 → HSL（H 无意义，S=0，L=灰度对应的亮度）
//   3. 用用户选的 H、S 替换进去，L 保留
//   4. 写成内联样式覆盖 :root
//
// 亮度保留是这套方案的关键：用户选深红，背景依然是深色，正文依然
// 比背景亮，对比度关系不变，不需要为每个组件单独调整。
//
// 限制（"实验性"的原因）：
//   - 板式主题（如 moonlight）自己定义了一套配色，本功能不叠加
//   - 纯黑/纯白（L=0 或 100）无法上色，会保持原样
//   - 文本强调色（--text-link 等）在极低饱和度下会显得脏

(function M10_customColor() {
  'use strict';

  const STYLE_ID = 'fw-custom-color-style';
  const STORAGE_KEY = 'fw-custom-accent';

  // 需要保留原亮度、只换色相与饱和度的变量。
  // 排除项：字体、尺寸（--font-mono / --sidebar-width 等）与
  // 含透明度的 rgba 阴影（改色会让阴影颜色发脏）。
  // 变量清单与灰度基准都来自 color-luma.js（由 boot.js 先加载）。
  // 这里不再维护名单，避免两处不同步。
  const LUMA_TABLE = window.FW_COLOR_LUMA || { dark: {}, light: {} };
  const COLOR_VARS = Object.keys(LUMA_TABLE.dark);

  // ---------- 颜色工具 ----------

  function hexToRgb(hex) {
    let h = String(hex || '')
      .trim()
      .replace('#', '');
    if (h.length === 3) {
      h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    }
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

  function hslToCss(h, s, l) {
    return 'hsl(' + Math.round(h) + ',' + Math.round(s) + '%,' + Math.round(l) + '%)';
  }

  // ---------- 读取当前主题的基准灰度 ----------

  // 取当前主题的灰度基准表。
  //
  // 不读 getComputedStyle：自定义配色本身就写在 :root 上，读回来的是
  // 已上色的值，二次计算会在旧结果上再叠一次，导致颜色越算越偏、极端
  // 情况下饱和度归零（表现为"配色突然变回默认"）。另外样式标签刚被
  // 移除时，同一次任务里 getComputedStyle 未必立即反映新值。
  function readBaseColors() {
    const theme = document.documentElement.getAttribute('data-theme') || 'dark';
    const table = theme === 'light' ? LUMA_TABLE.light : LUMA_TABLE.dark;
    const out = {};
    Object.keys(table || {}).forEach(function (name) {
      out[name] = { l: table[name] };
    });
    return out;
  }

  // ---------- 应用 / 清除 ----------

  function clearCustomColor() {
    const old = document.getElementById(STYLE_ID);
    if (old) old.remove();
  }

  /**
   * 应用自定义颜色。
   * @param {string} hex   用户选的主色，如 '#c05050'
   * @param {number} mix   上色强度 0~1。0 = 完全不上色（保持原灰度），
   *                       1 = 完全采用用户颜色的饱和度。
   * @param {boolean} [silent] 为 true 时不写入 localStorage（仅预览用）
   */
  function applyCustomColor(hex, mix, silent) {
    clearCustomColor();

    // 板式优先：板式自带一套配色，任何情况下都不叠加自定义色。
    // 这一步放在最前面，保证无论从哪个入口调用都受同一约束。
    const theme = document.documentElement.getAttribute('data-theme');
    if (theme && theme !== 'dark' && theme !== 'light') return false;

    const base = hexToRgb(hex);
    if (!base) return false;

    const target = rgbToHsl(base.r, base.g, base.b);
    const strength = typeof mix === 'number' ? Math.max(0, Math.min(1, mix)) : 0.6;

    const bases = readBaseColors();
    const lines = [':root {'];

    Object.keys(bases).forEach(function (name) {
      const b = bases[name];
      // 保留原亮度；色相用用户的；饱和度按强度插值。
      // 原变量是纯灰度（s=0），所以插值就是从 0 到 target.s。
      const s = target.s * strength * (b.l > 2 && b.l < 98 ? 1 : 0);
      if (s < 0.5) return; // 纯黑纯白不上色
      lines.push('  ' + name + ': ' + hslToCss(target.h, s, b.l) + ';');
    });

    lines.push('}');

    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = lines.join('\n');
    document.head.appendChild(style);

    if (!silent) {
      try {
        // 保存时必须保留 enabled 字段。
        //
        // 这里曾经直接写 { hex, mix }，把 enabled 弄丢了。而
        // restoreCustomColor 的第一道判断是 `obj.enabled !== true → return`，
        // 于是：
        //
        //   用户点"应用" → 样式立刻注入，当前页看着正常
        //   用户翻到任何其他页 → restore 读到没有 enabled 的记录 → 不套用
        //
        // 表现就是"自定义颜色只在设置那一页生效，一换页就没了"。
        //
        // enabled 的语义是"用户是否想让这个配色生效"，与"选了什么颜色"
        // 是两件事：改颜色不应该顺手把开关状态清掉。
        //
        // 首次调用（还没有任何记录）时设为 true：用户主动选色并应用，
        // 本身就是"我要用它"的表达。如果之后他关掉开关，setEnabled(false)
        // 会把状态记下来，这里就不会再覆盖回去。
        const prev = readSaved();
        const enabled = prev ? prev.enabled === true : true;
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ hex: hex, mix: strength, enabled: enabled }),
        );
      } catch (e) {}
    }

    return true;
  }

  // 读取已保存的配置。enabled 为 false 时不恢复——开关默认关闭，
  // 只有用户主动勾选过才会把 enabled 置为 true。
  function readSaved() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || !obj.hex) return null;
      return obj;
    } catch (e) {
      return null;
    }
  }

  function restoreCustomColor() {
    const obj = readSaved();
    if (!obj) return false;
    // 兼容旧数据：没有 enabled 字段时视为未启用，不自动套用
    if (obj.enabled !== true) return false;
    // 板式优先，applyCustomColor 内部也会再挡一次
    const theme = document.documentElement.getAttribute('data-theme');
    if (theme && theme !== 'dark' && theme !== 'light') return false;
    return applyCustomColor(obj.hex, obj.mix);
  }

  // 开关打开时标记 enabled，关闭时保留颜色值但标记为未启用，
  // 这样下次进入页面不会自动套用。
  //
  // 注意：不能依赖 localStorage 里已有记录——apply(silent=true) 不落盘，
  // 用户可能还没应用过就勾选了开关。所以这里允许传入完整色值补写。
  function setEnabled(on, hex, mix) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      let obj = null;
      try {
        obj = raw ? JSON.parse(raw) : null;
      } catch (e) {
        obj = null;
      }

      if (!obj || !obj.hex) {
        // 还没有记录：用调用方给的色值建一条
        if (!hex) return;
        obj = { hex: hex, mix: typeof mix === 'number' ? mix : 0.6 };
      }

      obj.enabled = !!on;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
    } catch (e) {}
  }

  // 关闭启用：撤掉配色，保留颜色值与强度，只把 enabled 置 false。
  // resetCustomColor 是"恢复默认并清空记录"，两者语义不同。
  function disableCustomColor() {
    clearCustomColor();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const obj = JSON.parse(raw);
      if (!obj || !obj.hex) return;
      obj.enabled = false;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
    } catch (e) {}
  }

  function resetCustomColor() {
    clearCustomColor();
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (e) {}
  }

  window.fw = window.fw || {};
  window.fw.customColor = {
    apply: applyCustomColor,
    reset: resetCustomColor,
    disable: disableCustomColor,
    restore: restoreCustomColor,
    setEnabled: setEnabled,
    readSaved: readSaved,
    vars: COLOR_VARS,
  };

  // 主题切换后按新主题的灰度重新计算。
  // 切到板式时 applyCustomColor 会拒绝生效，等于自动让位给板式。
  window.addEventListener('fw-theme-change', function () {
    setTimeout(function () {
      if (restoreCustomColor()) return;
      // 板式下清掉残留的自定义色，避免板式被旧配色污染
      const theme = document.documentElement.getAttribute('data-theme');
      if (theme && theme !== 'dark' && theme !== 'light') clearCustomColor();
    }, 60);
  });

  // 页面加载时恢复。只有用户之前明确启用过（enabled === true）才套用。
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', restoreCustomColor);
  } else {
    restoreCustomColor();
  }
})();
