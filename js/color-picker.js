// 取色器 UI
//
// 三种取色方式并存，符合绘图软件的习惯：
//   1. 方形色盘：横轴饱和度、纵轴亮度（最常用，所见即所得）
//   2. 圆形色盘：角度为色相、半径为饱和度
//   3. RGB 三滑块：精确输入
// 另外提供十六进制输入与上色强度滑块。
//
// 依赖：fw.customColor（custom-color.js）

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
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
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

  // ---------- 创建 UI ----------

  function createPicker(container, options) {
    options = options || {};
    const onChange = options.onChange || function () {};
    const state = { h: 0, s: 0.6, v: 0.75 };
    let mix = typeof options.mix === 'number' ? options.mix : 0.6;

    container.innerHTML = `
      <div class="cp-wrap">
        <div class="cp-panels">
          <div class="cp-square" id="cpSquare" title="横轴饱和度，纵轴亮度">
            <div class="cp-square-white"></div>
            <div class="cp-square-black"></div>
            <div class="cp-square-dot" id="cpSquareDot"></div>
          </div>
          <div class="cp-wheel-wrap">
            <canvas class="cp-wheel" id="cpWheel" width="160" height="160" title="角度为色相，半径为饱和度"></canvas>
            <div class="cp-wheel-dot" id="cpWheelDot"></div>
          </div>
        </div>

        <div class="cp-sliders">
          <label class="cp-slider-row">
            <span class="cp-slider-label">R</span>
            <input type="range" id="cpR" min="0" max="255" value="0" class="cp-range cp-range-r">
            <input type="number" id="cpRn" min="0" max="255" value="0" class="cp-num">
          </label>
          <label class="cp-slider-row">
            <span class="cp-slider-label">G</span>
            <input type="range" id="cpG" min="0" max="255" value="0" class="cp-range cp-range-g">
            <input type="number" id="cpGn" min="0" max="255" value="0" class="cp-num">
          </label>
          <label class="cp-slider-row">
            <span class="cp-slider-label">B</span>
            <input type="range" id="cpB" min="0" max="255" value="0" class="cp-range cp-range-b">
            <input type="number" id="cpBn" min="0" max="255" value="0" class="cp-num">
          </label>
        </div>

        <div class="cp-footer">
          <div class="cp-preview" id="cpPreview"></div>
          <input type="text" id="cpHex" class="cp-hex" maxlength="7" placeholder="#c05050">
          <label class="cp-mix-row">
            <span>上色强度</span>
            <input type="range" id="cpMix" min="0" max="100" value="60" class="cp-range">
            <span id="cpMixVal">60%</span>
          </label>
        </div>
      </div>`;

    const square = container.querySelector('#cpSquare');
    const squareDot = container.querySelector('#cpSquareDot');
    const wheel = container.querySelector('#cpWheel');
    const wheelDot = container.querySelector('#cpWheelDot');
    const preview = container.querySelector('#cpPreview');
    const hexInput = container.querySelector('#cpHex');
    const mixRange = container.querySelector('#cpMix');
    const mixVal = container.querySelector('#cpMixVal');

    // 圆形色盘：一次性绘制色相环（饱和度从中心到边缘 0→1）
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

    // syncUI 负责把当前色值刷到所有控件上。
    // notify 为 false 时只刷新界面、不回调 onChange——用于初始化
    // （setColor），避免页面一打开就把配色套上去。
    function syncUI(notify) {
      const rgb = currentRgb();
      // 方形色盘背景用当前色相
      const pure = hsvToRgb(state.h, 1, 1);
      square.style.background = rgbToHex(pure.r, pure.g, pure.b);
      squareDot.style.left = state.s * 100 + '%';
      squareDot.style.top = (1 - state.v) * 100 + '%';

      const ang = ((state.h - 90) * Math.PI) / 180;
      const dist = state.s * (wheel.width / 2 - 1);
      wheelDot.style.left = wheel.width / 2 + Math.cos(ang) * dist + 'px';
      wheelDot.style.top = wheel.width / 2 + Math.sin(ang) * dist + 'px';

      const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
      preview.style.background = hex;
      hexInput.value = hex;
      container.querySelector('#cpR').value = rgb.r;
      container.querySelector('#cpG').value = rgb.g;
      container.querySelector('#cpB').value = rgb.b;
      container.querySelector('#cpRn').value = rgb.r;
      container.querySelector('#cpGn').value = rgb.g;
      container.querySelector('#cpBn').value = rgb.b;

      if (notify !== false) onChange(hex, mix / 100);
    }

    function setFromRgb(r, g, b, fromSlider) {
      const hsv = rgbToHsv(r, g, b);
      // 从滑块调整时保留原色相/饱和度语义：只有非灰时才更新 h
      if (!fromSlider || hsv.s > 0.001) {
        if (hsv.s > 0.001) state.h = hsv.h;
        state.s = hsv.s;
      }
      state.v = hsv.v;
      syncUI();
    }

    // ---- 方形色盘拖动 ----
    function squarePick(e) {
      const rect = square.getBoundingClientRect();
      const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      state.s = px;
      state.v = 1 - py;
      syncUI();
    }
    square.addEventListener('pointerdown', function (e) {
      square.setPointerCapture(e.pointerId);
      squarePick(e);
      const move = function (ev) {
        squarePick(ev);
      };
      const up = function () {
        square.removeEventListener('pointermove', move);
        square.removeEventListener('pointerup', up);
      };
      square.addEventListener('pointermove', move);
      square.addEventListener('pointerup', up);
    });

    // ---- 圆形色盘拖动 ----
    function wheelPick(e) {
      const rect = wheel.getBoundingClientRect();
      const cx = rect.width / 2;
      const cy = rect.height / 2;
      const dx = e.clientX - rect.left - cx;
      const dy = e.clientY - rect.top - cy;
      const dist = Math.min(1, Math.sqrt(dx * dx + dy * dy) / (rect.width / 2 - 1));
      let ang = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
      if (ang < 0) ang += 360;
      state.h = ang;
      state.s = dist;
      syncUI();
    }
    wheel.addEventListener('pointerdown', function (e) {
      wheel.setPointerCapture(e.pointerId);
      wheelPick(e);
      const move = function (ev) {
        wheelPick(ev);
      };
      const up = function () {
        wheel.removeEventListener('pointermove', move);
        wheel.removeEventListener('pointerup', up);
      };
      wheel.addEventListener('pointermove', move);
      wheel.addEventListener('pointerup', up);
    });

    // ---- RGB 滑块与数字 ----
    ['R', 'G', 'B'].forEach(function (ch) {
      const range = container.querySelector('#cp' + ch);
      const num = container.querySelector('#cp' + ch + 'n');
      const handler = function () {
        const rgb = currentRgb();
        const v = Number(range.value);
        if (ch === 'R') rgb.r = v;
        else if (ch === 'G') rgb.g = v;
        else rgb.b = v;
        setFromRgb(rgb.r, rgb.g, rgb.b, true);
      };
      range.addEventListener('input', handler);
      num.addEventListener('change', function () {
        range.value = num.value;
        handler();
      });
    });

    // ---- 十六进制输入 ----
    hexInput.addEventListener('change', function () {
      const rgb = hexToRgb(hexInput.value);
      if (rgb) setFromRgb(rgb.r, rgb.g, rgb.b, false);
      else syncUI();
    });

    // ---- 上色强度 ----
    mixRange.addEventListener('input', function () {
      mix = Number(mixRange.value);
      mixVal.textContent = mix + '%';
      syncUI();
    });

    return {
      setColor: function (hex, strength) {
        const rgb = hexToRgb(hex);
        if (rgb) {
          const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
          if (hsv.s > 0.001) state.h = hsv.h;
          state.s = hsv.s;
          state.v = hsv.v;
        }
        if (typeof strength === 'number') {
          mix = Math.round(strength * 100);
          mixRange.value = mix;
          mixVal.textContent = mix + '%';
        }
        // notify=false：只刷界面，不触发 onChange。
        // 初始化时套用配色会让"未勾选启用"也生效，这是之前的 bug。
        syncUI(false);
      },
      getColor: function () {
        const rgb = currentRgb();
        return { hex: rgbToHex(rgb.r, rgb.g, rgb.b), mix: mix / 100 };
      },
    };
  }

  window.fw = window.fw || {};
  window.fw.createColorPicker = createPicker;
})();

// 取色器样式。内联注入，避免改动 common.css 影响其他页面。
(function M10_colorPickerCSS() {
  'use strict';
  if (document.getElementById('cp-style')) return;
  const css = `
.cp-wrap { display: flex; flex-direction: column; gap: 12px; }
.cp-panels { display: flex; gap: 14px; align-items: flex-start; flex-wrap: wrap; }
.cp-square {
  position: relative; width: 160px; height: 160px; border-radius: 6px;
  cursor: crosshair; overflow: hidden; flex-shrink: 0;
  border: 1px solid var(--border-light);
}
.cp-square-white, .cp-square-black { position: absolute; inset: 0; }
.cp-square-white { background: linear-gradient(to right, #fff, rgba(255,255,255,0)); }
.cp-square-black { background: linear-gradient(to top, #000, rgba(0,0,0,0)); }
.cp-square-dot {
  position: absolute; width: 12px; height: 12px; border-radius: 50%;
  border: 2px solid #fff; box-shadow: 0 0 0 1px rgba(0,0,0,.6), 0 0 4px rgba(0,0,0,.4);
  transform: translate(-50%, -50%); pointer-events: none;
}
.cp-wheel-wrap { position: relative; width: 160px; height: 160px; flex-shrink: 0; }
.cp-wheel { width: 160px; height: 160px; cursor: crosshair; border-radius: 50%; }
.cp-wheel-dot {
  position: absolute; width: 12px; height: 12px; border-radius: 50%;
  border: 2px solid #fff; box-shadow: 0 0 0 1px rgba(0,0,0,.6);
  transform: translate(-50%, -50%); pointer-events: none;
}
.cp-sliders { display: flex; flex-direction: column; gap: 6px; }
.cp-slider-row { display: flex; align-items: center; gap: 8px; font-size: .8rem; }
.cp-slider-label { width: 14px; color: var(--text-muted); }
.cp-range { flex: 1; min-width: 120px; height: 14px; border-radius: 7px; appearance: none; outline: none; }
.cp-range-r { background: linear-gradient(to right, #000, #f00); }
.cp-range-g { background: linear-gradient(to right, #000, #0f0); }
.cp-range-b { background: linear-gradient(to right, #000, #00f); }
.cp-range::-webkit-slider-thumb {
  appearance: none; width: 14px; height: 14px; border-radius: 50%;
  background: #fff; border: 1px solid #666; cursor: pointer;
}
.cp-num {
  width: 52px; padding: 2px 6px; font-size: .78rem; text-align: right;
  border: 1px solid var(--border-light); border-radius: 4px;
  background: var(--bg-input, var(--bg-card)); color: var(--text-primary);
}
.cp-footer { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.cp-preview {
  width: 36px; height: 36px; border-radius: 6px; flex-shrink: 0;
  border: 1px solid var(--border-light);
}
.cp-hex {
  width: 100px; padding: 6px 8px; font-family: var(--font-mono); font-size: .8rem;
  border: 1px solid var(--border-light); border-radius: 4px;
  background: var(--bg-input, var(--bg-card)); color: var(--text-primary);
}
.cp-mix-row { display: flex; align-items: center; gap: 8px; font-size: .8rem; color: var(--text-secondary); }
#cpMixVal { width: 38px; text-align: right; color: var(--text-muted); }
`;
  const style = document.createElement('style');
  style.id = 'cp-style';
  style.textContent = css;
  document.head.appendChild(style);
})();
