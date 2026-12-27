// 取色器 UI —— 三视图切换（圆形色盘 / 方形色盘 / RGB）
//
// 依赖：fw.customColor（custom-color.js）
//
// 对外接口：
//   fw.createColorPicker(root, { onChange, mix }) -> {
//     setColor(hex, mix),   // 只刷界面，不回调
//     getColor(),           // { hex, mix }
//     setView('wheel'|'square'|'rgb'),
//     destroy()
//   }
//
// 三种视图共用同一份 state（h/s/v）与同一个 onChange，切换视图不丢当前颜色。

(function M10_colorPicker() {
  'use strict';

  // ---------- 颜色换算 ----------

  function hsvToRgb(h, s, v) {
    h = ((h % 360) + 360) % 360;
    const c = v * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = v - c;
    let r = 0;
    let g = 0;
    let b = 0;
    if (h < 60) {
      r = c;
      g = x;
    } else if (h < 120) {
      r = x;
      g = c;
    } else if (h < 180) {
      g = c;
      b = x;
    } else if (h < 240) {
      g = x;
      b = c;
    } else if (h < 300) {
      r = x;
      b = c;
    } else {
      r = c;
      b = x;
    }
    return {
      r: Math.round((r + m) * 255),
      g: Math.round((g + m) * 255),
      b: Math.round((b + m) * 255),
    };
  }

  function rgbToHsv(r, g, b) {
    r /= 255;
    g /= 255;
    b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return { h: h, s: max === 0 ? 0 : d / max, v: max };
  }

  function rgbToHex(r, g, b) {
    const f = function (n) {
      const s = Math.max(0, Math.min(255, Math.round(n))).toString(16);
      return s.length === 1 ? '0' + s : s;
    };
    return '#' + f(r) + f(g) + f(b);
  }

  function hexToRgb(hex) {
    const h = String(hex || '')
      .trim()
      .replace('#', '');
    const full = h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h;
    if (!/^[0-9a-f]{6}$/i.test(full)) return null;
    return {
      r: parseInt(full.slice(0, 2), 16),
      g: parseInt(full.slice(2, 4), 16),
      b: parseInt(full.slice(4, 6), 16),
    };
  }

  // ---------- 创建 ----------

  function createPicker(root, options) {
    options = options || {};
    const onChange = options.onChange || function () {};
    const state = { h: 0, s: 0.6, v: 0.75 };
    let mix = typeof options.mix === 'number' ? options.mix : 0.6;
    let view = 'wheel';
    const silent = false;

    // ---- 骨架：三个视图容器同时存在，按需显示 ----
    root.innerHTML = `
      <div class="cp-view cp-view-wheel" data-view="wheel">
        <div class="cp-wheel-wrap">
          <canvas class="cp-wheel" width="200" height="200"></canvas>
          <div class="cp-wheel-dot"></div>
        </div>
      </div>

      <div class="cp-view cp-view-square" data-view="square" hidden>
        <div class="cp-square-area">
          <div class="cp-square">
            <div class="cp-square-white"></div>
            <div class="cp-square-black"></div>
            <div class="cp-square-dot"></div>
          </div>
          <div class="cp-hue-bar">
            <div class="cp-hue-dot"></div>
          </div>
        </div>
      </div>

      <div class="cp-view cp-view-rgb" data-view="rgb" hidden>
        <div class="cp-rgb-rows">
          <label class="cp-rgb-row">
            <span class="cp-rgb-label">R</span>
            <input type="range" class="cp-rgb-range cp-rgb-r" min="0" max="255" value="0">
            <input type="text" class="cp-rgb-num cp-rgb-rn" inputmode="numeric" maxlength="3" value="0">
          </label>
          <label class="cp-rgb-row">
            <span class="cp-rgb-label">G</span>
            <input type="range" class="cp-rgb-range cp-rgb-g" min="0" max="255" value="0">
            <input type="text" class="cp-rgb-num cp-rgb-gn" inputmode="numeric" maxlength="3" value="0">
          </label>
          <label class="cp-rgb-row">
            <span class="cp-rgb-label">B</span>
            <input type="range" class="cp-rgb-range cp-rgb-b" min="0" max="255" value="0">
            <input type="text" class="cp-rgb-num cp-rgb-bn" inputmode="numeric" maxlength="3" value="0">
          </label>
        </div>
      </div>`;

    const views = {
      wheel: root.querySelector('.cp-view-wheel'),
      square: root.querySelector('.cp-view-square'),
      rgb: root.querySelector('.cp-view-rgb'),
    };
    const wheel = root.querySelector('.cp-wheel');
    const wheelDot = root.querySelector('.cp-wheel-dot');
    const square = root.querySelector('.cp-square');
    const squareDot = root.querySelector('.cp-square-dot');
    const hueBar = root.querySelector('.cp-hue-bar');
    const hueDot = root.querySelector('.cp-hue-dot');

    // ---- 圆形色盘：一次性绘制 ----
    (function drawWheel() {
      const ctx = wheel.getContext('2d');
      const size = wheel.width;
      const cx = size / 2;
      const cy = size / 2;
      const radius = size / 2 - 1;
      const img = ctx.createImageData(size, size);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const dx = x - cx;
          const dy = y - cy;
          const dist = Math.sqrt(dx * dx + dy * dy);
          const idx = (y * size + x) * 4;
          if (dist > radius) {
            img.data[idx + 3] = 0;
            continue;
          }
          const ang = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
          const sat = dist / radius;
          const rgb = hsvToRgb(ang, sat, 1);
          img.data[idx] = rgb.r;
          img.data[idx + 1] = rgb.g;
          img.data[idx + 2] = rgb.b;
          img.data[idx + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    })();

    function currentRgb() {
      return hsvToRgb(state.h, state.s, state.v);
    }

    // notify 为 false 时只刷新界面，不触发 onChange（用于初始化）
    function syncUI(notify) {
      const rgb = currentRgb();
      const hex = rgbToHex(rgb.r, rgb.g, rgb.b);

      // 圆形色盘：按角度与半径定位
      const ang = ((state.h - 90) * Math.PI) / 180;
      const dist = state.s * (wheel.width / 2 - 1);
      wheelDot.style.left = wheel.width / 2 + Math.cos(ang) * dist + 'px';
      wheelDot.style.top = wheel.width / 2 + Math.sin(ang) * dist + 'px';

      // 方形色盘：底色为纯色相，叠加白/黑渐变
      const pure = hsvToRgb(state.h, 1, 1);
      square.style.background = rgbToHex(pure.r, pure.g, pure.b);
      squareDot.style.left = state.s * 100 + '%';
      squareDot.style.top = (1 - state.v) * 100 + '%';

      // 右侧色相条
      hueDot.style.top = (state.h / 360) * 100 + '%';

      // RGB 三行
      root.querySelector('.cp-rgb-r').value = rgb.r;
      root.querySelector('.cp-rgb-g').value = rgb.g;
      root.querySelector('.cp-rgb-b').value = rgb.b;
      root.querySelector('.cp-rgb-rn').value = rgb.r;
      root.querySelector('.cp-rgb-gn').value = rgb.g;
      root.querySelector('.cp-rgb-bn').value = rgb.b;

      if (notify !== false) onChange(hex, mix / 100);
    }

    function setFromRgb(r, g, b) {
      const hsv = rgbToHsv(r, g, b);
      if (hsv.s > 0.001) state.h = hsv.h;
      state.s = hsv.s;
      state.v = hsv.v;
      syncUI();
    }

    // ---- 拖拽通用 ----
    function bindDrag(el, onMove) {
      el.addEventListener('pointerdown', function (e) {
        el.setPointerCapture(e.pointerId);
        onMove(e);
        const move = function (ev) {
          onMove(ev);
        };
        const up = function () {
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
          el.removeEventListener('pointercancel', up);
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
      });
    }

    // 圆形色盘
    bindDrag(wheel, function (e) {
      const rect = wheel.getBoundingClientRect();
      const cx = rect.width / 2;
      const cy = rect.height / 2;
      const dx = e.clientX - rect.left - cx;
      const dy = e.clientY - rect.top - cy;
      const dist = Math.min(1, Math.sqrt(dx * dx + dy * dy) / (rect.width / 2 - 1));
      let a = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
      if (a < 0) a += 360;
      state.h = a;
      state.s = dist;
      syncUI();
    });

    // 方形色盘
    bindDrag(square, function (e) {
      const rect = square.getBoundingClientRect();
      const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      state.s = px;
      state.v = 1 - py;
      syncUI();
    });

    // 色相条
    if (hueBar) {
      bindDrag(hueBar, function (e) {
        const rect = hueBar.getBoundingClientRect();
        const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
        state.h = py * 360;
        syncUI();
      });
    }

    // RGB 滑块与数字框
    ['r', 'g', 'b'].forEach(function (ch) {
      const range = root.querySelector('.cp-rgb-' + ch);
      const num = root.querySelector('.cp-rgb-' + ch + 'n');
      if (!range || !num) return;
      range.addEventListener('input', function () {
        const rgb = currentRgb();
        rgb[ch] = Number(range.value);
        setFromRgb(rgb.r, rgb.g, rgb.b);
      });
      // 输入时允许暂时为空或超范围，失焦/回车才归一化
      num.addEventListener('input', function () {
        let v = num.value.replace(/[^\d]/g, '');
        if (v.length > 3) v = v.slice(0, 3);
        if (v !== num.value) num.value = v;
        const n = Number(v);
        if (v !== '' && !isNaN(n) && n >= 0 && n <= 255) {
          const rgb = currentRgb();
          rgb[ch] = n;
          setFromRgb(rgb.r, rgb.g, rgb.b);
        }
      });
      num.addEventListener('blur', function () {
        let n = Number(num.value.replace(/[^\d]/g, ''));
        if (isNaN(n)) n = 0;
        n = Math.max(0, Math.min(255, n));
        const rgb = currentRgb();
        rgb[ch] = n;
        setFromRgb(rgb.r, rgb.g, rgb.b);
      });
    });

    // ---- 视图切换 ----
    function setView(name) {
      if (!views[name]) return;
      view = name;
      Object.keys(views).forEach(function (k) {
        views[k].hidden = k !== name;
      });
      // 圆形色盘在隐藏状态下 canvas 尺寸为 0，切回来时重绘一次
      if (name === 'wheel') syncUI(false);
    }

    setView('wheel');
    syncUI(false);

    return {
      setView: setView,
      getView: function () {
        return view;
      },
      setColor: function (hex, strength) {
        const rgb = hexToRgb(hex);
        if (rgb) {
          const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
          if (hsv.s > 0.001) state.h = hsv.h;
          state.s = hsv.s;
          state.v = hsv.v;
        }
        if (typeof strength === 'number') {
          mix = Math.round(Math.max(0, Math.min(1, strength)) * 100);
        }
        syncUI(false);
      },
      setMix: function (strength) {
        mix = Math.round(Math.max(0, Math.min(1, strength)) * 100);
        syncUI();
      },
      getColor: function () {
        const rgb = currentRgb();
        return { hex: rgbToHex(rgb.r, rgb.g, rgb.b), mix: mix / 100 };
      },
      destroy: function () {
        root.innerHTML = '';
      },
    };
  }

  window.fw = window.fw || {};
  window.fw.createColorPicker = createPicker;
})();

// ============================================================
// 样式（内联注入）
// ============================================================

(function M10_colorPickerCSS() {
  'use strict';
  if (document.getElementById('cp-style')) return;

  const css = `
/* 弹窗外壳 */
.cc-modal {
  position: fixed;
  inset: 0;
  z-index: 9200;
  background: rgba(0, 0, 0, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.cc-modal[hidden] {
  display: none;
}
/* 打开动画：与 .auth-modal 一致 */
.cc-modal:not([hidden]) {
  animation: fw-modal-fade 0.16s ease-out;
}
.cc-modal:not([hidden]) .cc-dialog {
  animation: fw-modal-rise 0.18s cubic-bezier(0.4, 0, 0.2, 1);
}
.cc-dialog {
  background: var(--bg-card);
  color: var(--text-primary);
  border: 1px solid var(--border-main);
  border-radius: 8px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
  width: min(460px, 100%);
  max-height: 90vh;
  overflow: auto;
  padding: 16px;
}

/* 顶部三个视图切换 */
.cc-tabs {
  display: flex;
  gap: 6px;
  margin-bottom: 14px;
  border-bottom: 1px solid var(--border-light);
  padding-bottom: 10px;
}
.cc-tab {
  flex: 1;
  padding: 7px 10px;
  font-size: 0.82rem;
  cursor: pointer;
  background: var(--modal-btn-bg);
  color: var(--modal-btn-text);
  border: 1px solid var(--modal-btn-border);
  border-radius: 4px;
  transition:
    background 0.15s,
    color 0.15s;
}
.cc-tab:hover {
  background: var(--modal-btn-hover);
  color: var(--modal-btn-hover-text);
}
.cc-tab.active {
  background: var(--nav-active-bg);
  color: var(--text-link-hover);
  border-color: var(--border-hover);
}

/* 视图容器 */
.cc-body {
  display: flex;
  justify-content: center;
}
.cp-view[hidden] {
  display: none;
}
/* 切换视图（圆形色盘 / 方形色盘 / RGB）时淡入 */
.cp-view:not([hidden]) {
  animation: fw-fade-in 0.16s cubic-bezier(0.4, 0, 0.2, 1);
}

/* 圆形色盘 */
.cp-wheel-wrap {
  position: relative;
  width: 200px;
  height: 200px;
  flex-shrink: 0;
}
.cp-wheel {
  width: 200px;
  height: 200px;
  border-radius: 50%;
  cursor: crosshair;
  display: block;
}
.cp-wheel-dot {
  position: absolute;
  width: 13px;
  height: 13px;
  border-radius: 50%;
  border: 2px solid #fff;
  box-shadow:
    0 0 0 1px rgba(0, 0, 0, 0.65),
    0 1px 4px rgba(0, 0, 0, 0.5);
  transform: translate(-50%, -50%);
  pointer-events: none;
}

/* 方形色盘 + 右侧色相条 */
.cp-square-area {
  display: flex;
  gap: 12px;
  align-items: flex-start;
}
.cp-square {
  position: relative;
  width: 190px;
  height: 190px;
  border-radius: 5px;
  cursor: crosshair;
  overflow: hidden;
  flex-shrink: 0;
  border: 1px solid var(--border-light);
}
.cp-square-white,
.cp-square-black {
  position: absolute;
  inset: 0;
}
.cp-square-white {
  background: linear-gradient(to right, #fff, rgba(255, 255, 255, 0));
}
.cp-square-black {
  background: linear-gradient(to top, #000, rgba(0, 0, 0, 0));
}
.cp-square-dot {
  position: absolute;
  width: 13px;
  height: 13px;
  border-radius: 50%;
  border: 2px solid #fff;
  box-shadow:
    0 0 0 1px rgba(0, 0, 0, 0.65),
    0 1px 4px rgba(0, 0, 0, 0.5);
  transform: translate(-50%, -50%);
  pointer-events: none;
}
.cp-hue-bar {
  position: relative;
  width: 20px;
  height: 190px;
  border-radius: 10px;
  cursor: pointer;
  flex-shrink: 0;
  border: 1px solid var(--border-light);
  background: linear-gradient(
    to bottom,
    #f00 0%,
    #ff0 16.66%,
    #0f0 33.33%,
    #0ff 50%,
    #00f 66.66%,
    #f0f 83.33%,
    #f00 100%
  );
}
.cp-hue-dot {
  position: absolute;
  left: 50%;
  width: 22px;
  height: 8px;
  border-radius: 4px;
  background: #fff;
  border: 1px solid rgba(0, 0, 0, 0.6);
  transform: translate(-50%, -50%);
  pointer-events: none;
}

/* RGB 三行 */
.cp-rgb-rows {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  padding: 8px 4px;
}
.cp-rgb-row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 0.8rem;
}
.cp-rgb-label {
  width: 14px;
  color: var(--text-muted);
  flex-shrink: 0;
}
.cp-rgb-range {
  flex: 1;
  min-width: 0;
  height: 14px;
  border-radius: 7px;
  appearance: none;
  -webkit-appearance: none;
  outline: none;
}
.cp-rgb-r {
  background: linear-gradient(to right, #000, #f00);
}
.cp-rgb-g {
  background: linear-gradient(to right, #000, #0f0);
}
.cp-rgb-b {
  background: linear-gradient(to right, #000, #00f);
}
.cp-rgb-range::-webkit-slider-thumb {
  appearance: none;
  -webkit-appearance: none;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #fff;
  border: 1px solid #555;
  cursor: pointer;
}
.cp-rgb-range::-moz-range-thumb {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #fff;
  border: 1px solid #555;
  cursor: pointer;
}

/* 数字框：给足宽度，右对齐 + 等宽字体，避免三位数被裁 */
.cp-rgb-num {
  width: 62px;
  min-width: 62px;
  padding: 5px 8px;
  font-family: var(--font-mono);
  font-size: 0.8rem;
  font-variant-numeric: tabular-nums;
  text-align: right;
  border: 1px solid var(--border-light);
  border-radius: 4px;
  background: var(--bg-input, var(--bg-card));
  color: var(--text-primary);
  box-sizing: border-box;
}

/* 十六进制 + 对比 + 强度 */
.cc-hex-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--border-light);
  flex-wrap: wrap;
}
.cc-hex-label {
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 0.85rem;
}
.cc-hex-input {
  width: 96px;
  padding: 6px 9px;
  font-family: var(--font-mono);
  font-size: 0.82rem;
  border: 1px solid var(--border-light);
  border-radius: 4px;
  background: var(--bg-input, var(--bg-card));
  color: var(--text-primary);
  box-sizing: border-box;
}
.cc-compare {
  display: flex;
  align-items: center;
  gap: 6px;
}
.cc-swatch {
  width: 26px;
  height: 26px;
  border-radius: 4px;
  border: 1px solid var(--border-light);
  flex-shrink: 0;
}
.cc-arrow {
  color: var(--text-muted);
  font-size: 0.75rem;
}
.cc-mix {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.78rem;
  color: var(--text-secondary);
  margin-left: auto;
}
.cc-mix-range {
  width: 92px;
  height: 12px;
}
.cc-mix-val {
  width: 36px;
  text-align: right;
  color: var(--text-muted);
}

/* 三个按钮 */
.cc-actions {
  display: flex;
  gap: 8px;
  margin-top: 16px;
  justify-content: flex-end;
}

/* ============ 偏好设置里的杂项 ============ */

/* 「实验性」标签：紧跟在标题文字右侧，不换行 */
.cc-experimental {
  display: inline-block;
  margin-left: 6px;
  padding: 0 4px;
  font-size: 0.7rem;
  line-height: 1.5;
  color: #c08030;
  border: 1px solid #c08030;
  border-radius: 3px;
  white-space: nowrap;
  vertical-align: middle;
}

/* 「更改」按钮：与 .settings-select 等宽等高，右对齐 */
.cc-change-btn {
  min-width: 90px;
  height: 32px;
  padding: 6px 30px 6px 10px;
  font-size: 0.85rem;
  letter-spacing: 1px;
  border-radius: 2px;
  box-sizing: border-box;
}

/* ============ 邮箱列表 / 添加邮箱 弹窗 ============ */

.em-modal {
  position: fixed;
  inset: 0;
  z-index: 9100;
  background: rgba(0, 0, 0, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.em-modal[hidden] {
  display: none;
}
/* 打开动画：与 .auth-modal 一致（display 切换不参与 transition，用 animation） */
.em-modal:not([hidden]) {
  animation: fw-modal-fade 0.16s ease-out;
}
.em-modal:not([hidden]) .em-dialog {
  animation: fw-modal-rise 0.18s cubic-bezier(0.4, 0, 0.2, 1);
}
/* 叠在列表弹窗之上的第二层 */
.em-modal-top {
  z-index: 9300;
  background: rgba(0, 0, 0, 0.45);
}

.em-dialog {
  background: var(--bg-card);
  color: var(--text-primary);
  border: 1px solid var(--border-main);
  border-radius: 8px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
  width: min(420px, 100%);
  max-height: 80vh;
  display: flex;
  flex-direction: column;
  padding: 16px;
}

.em-title {
  font-size: 0.95rem;
  color: var(--text-link-hover);
  letter-spacing: 1px;
  padding-bottom: 10px;
  margin-bottom: 12px;
  border-bottom: 1px solid var(--border-light);
}

/* 邮箱列表：一行一个 */
.em-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow: auto;
  min-height: 60px;
}
.em-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  font-size: 0.84rem;
  background: var(--bg-wrapper);
  border: 1px solid var(--border-light);
  border-radius: 4px;
}
.em-item-addr {
  flex: 1;
  min-width: 0;
  word-break: break-all;
  font-family: var(--font-mono);
  color: var(--text-secondary);
}
.em-primary-tag {
  flex-shrink: 0;
  padding: 0 4px;
  font-size: 0.7rem;
  color: var(--text-link);
  border: 1px solid var(--border-main);
  border-radius: 3px;
}
.em-remove-btn {
  flex-shrink: 0;
  padding: 3px 10px;
  font: inherit;
  font-size: 0.76rem;
  color: var(--text-muted);
  background: transparent;
  border: 1px solid var(--border-light);
  border-radius: 4px;
  cursor: pointer;
  transition: color 0.2s ease, border-color 0.2s ease, background 0.2s ease;
}
.em-remove-btn:hover {
  color: #e05050;
  border-color: rgba(224, 80, 80, 0.55);
  background: rgba(224, 80, 80, 0.08);
}
.em-remove-btn:focus-visible {
  outline: 2px solid var(--text-link);
  outline-offset: 2px;
}
.em-hint {
  font-size: 0.76rem;
  line-height: 1.6;
  color: var(--text-muted);
}
.em-empty {
  padding: 18px 0;
  text-align: center;
  font-size: 0.83rem;
  color: var(--text-muted);
}

/* 添加邮箱表单 */
.em-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.em-form-row {
  display: flex;
  gap: 8px;
}
.em-form-row input {
  flex: 1;
  min-width: 0;
  padding: 6px 10px;
  font-size: 0.85rem;
  border: 1px solid var(--border-light);
  border-radius: 4px;
  background: var(--bg-input, var(--bg-wrapper));
  color: var(--text-primary);
  box-sizing: border-box;
}
.em-msg {
  font-size: 0.8rem;
  min-height: 1.2em;
  color: var(--text-muted);
}

/* 弹窗底部按钮区 */
.em-actions {
  display: flex;
  gap: 8px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--border-light);
  justify-content: flex-start;
}
`;

  const style = document.createElement('style');
  style.id = 'cp-style';
  style.textContent = css;
  document.head.appendChild(style);
})();
