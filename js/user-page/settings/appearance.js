// 用户页面：设置面板 · 外观
//
// 明暗主题、自定义颜色主题、样式插件、Tab 缩进偏好、页面框架显示。
//
// ctx.tabSize 是可变共享状态：改完之后要写回 ctx.tabSize（片段里已经是
// ctx.tabSize = newSize 的写法）。拆分前它是外层 IIFE 的 let，
// 本段赋值其它段能读到；现在各模块是独立闭包，写局部变量别处看不到。

(function () {
  'use strict';

  window.fw.userPage.register('settings.appearance', function (ctx) {
    const fw = ctx.fw;
    const el = ctx.el;

    // ---------- 明暗主题 ----------
    //
    // 只有明暗两档。板式（如 moonlight）优先于明暗：当前若是板式，
    // 下拉框禁用并显示"跟随板式"，不提供切换，避免把板式覆盖成
    // dark / light。
    //
    // 板式页面的 data-theme 由页面 HTML 直接写死（如
    // theme_moonlight.html 的 data-theme="moonlight"），theme-init.js
    // 遇到非 dark/light 的值时不读取 localStorage，所以板式天然优先。

    const themeSelect = el('usThemeMode');
    if (themeSelect) {
      const currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';
      const isBoard = currentTheme !== 'dark' && currentTheme !== 'light';

      if (isBoard) {
        // 板式优先：不提供明暗切换
        themeSelect.disabled = true;
        themeSelect.innerHTML = '<option value="">跟随板式</option>';
        themeSelect.value = '';
      } else {
        themeSelect.value = currentTheme;
        themeSelect.addEventListener('change', function () {
          const next = themeSelect.value;
          if (next !== 'dark' && next !== 'light') return;

          // 交给 fw.setTheme 统一处理：它会写 data-theme、存 localStorage、
          // 加 .theme-transitioning 过渡类，并通知其它模块。
          //
          // 不要在这里先 setAttribute 再派发事件——applyTheme 开头有一句
          // "若 data-theme 已等于目标值就直接 return"，先设值会让它提前
          // 返回，过渡类与后续同步全部跳过，表现为"切到暗色没反应"。
          if (window.fw && typeof window.fw.setTheme === 'function') {
            window.fw.setTheme(next);
          } else {
            // 兜底：fw 未就绪时至少把主题切过去
            document.documentElement.setAttribute('data-theme', next);
            try {
              localStorage.setItem('theme', next);
            } catch (e) {}
            window.dispatchEvent(new CustomEvent('fw-theme-change', { detail: { theme: next } }));
          }

          themeSelect.blur();
          if (window.fw && fw.ui && fw.ui.toast) {
            fw.ui.toast(next === 'light' ? '已切换到亮色' : '已切换到暗色');
          }
        });
      }
    }


    // ---------- 自定义颜色主题（实验性） ----------
    //
    // 交互模型：没有"启用/关闭"状态，只有一个「更改」按钮。
    // 点开是类弹窗，含三视图切换 + 十六进制 + 对比色块 + 上色强度 +
    // 应用 / 取消 / 恢复默认。
    //
    // 持久化：只有点「应用」才写入 localStorage（enabled:true），
    // 「取消」回滚到打开弹窗时的状态，「恢复默认」清除设置。
    // 拖动取色器时实时预览，但不落盘，取消即可还原。

    const ccOpen = el('usCustomColorOpen');
    const ccModal = el('usCustomColorModal');
    const ccRoot = el('usColorPickerRoot');
    const ccHex = el('usCcHex');
    const ccOld = el('usCcOld');
    const ccNew = el('usCcNew');
    const ccMix = el('usCcMix');
    const ccMixVal = el('usCcMixVal');
    const ccApply = el('usCcApply');
    const ccCancel = el('usCcCancel');
    const ccReset = el('usCcReset');

    let ccPicker = null;
    // 打开弹窗时的快照，用于「取消」回滚
    let ccSnapshot = null;

    function readSavedColor() {
      try {
        const raw = localStorage.getItem('fw-custom-accent');
        if (!raw) return null;
        const obj = JSON.parse(raw);
        if (!obj || !obj.hex) return null;
        return obj;
      } catch (e) {
        return null;
      }
    }

    function syncHexRow(hex, mixPct) {
      if (ccHex) ccHex.value = hex.replace('#', '');
      if (ccNew) ccNew.style.background = hex;
      if (ccMix) ccMix.value = mixPct;
      if (ccMixVal) ccMixVal.textContent = mixPct + '%';
    }

    if (ccOpen && ccModal && ccRoot && window.fw.createColorPicker) {
      const saved = readSavedColor();

      // 「原来的颜色」色块：始终显示当前主题的正文色，作为对比基准
      if (ccOld) {
        const base =
          getComputedStyle(document.documentElement).getPropertyValue('--bg-card').trim() ||
          '#1a1a1a';
        ccOld.style.background = base;
      }

      ccPicker = window.fw.createColorPicker(ccRoot, {
        onChange: function (hex, mix) {
          // 实时预览：立刻套用，但不写 localStorage。
          // 「取消」时用快照还原。
          if (window.fw.customColor) window.fw.customColor.apply(hex, mix, true);
          syncHexRow(hex, Math.round(mix * 100));
        },
      });

      // 顶部三个视图标签
      const tabs = document.querySelectorAll('.cc-tab');
      function activateTab(view) {
        for (let i = 0; i < tabs.length; i++) {
          tabs[i].classList.toggle('active', tabs[i].getAttribute('data-view') === view);
        }
        if (ccPicker) ccPicker.setView(view);
      }
      for (let i = 0; i < tabs.length; i++) {
        tabs[i].addEventListener('click', function () {
          activateTab(tabs[i].getAttribute('data-view'));
        });
      }
      activateTab('wheel'); // 默认圆形色盘

      // 十六进制输入
      if (ccHex) {
        ccHex.addEventListener('input', function () {
          const v = ccHex.value.replace(/[^\da-fA-F]/g, '').slice(0, 6);
          if (v !== ccHex.value) ccHex.value = v;
        });
        ccHex.addEventListener('change', function () {
          const v = ccHex.value.trim();
          if (/^[0-9a-fA-F]{6}$/.test(v)) {
            const c = ccPicker.getColor();
            ccPicker.setColor('#' + v, c.mix);
          } else {
            // 非法值：还原成当前色
            const c = ccPicker.getColor();
            ccHex.value = c.hex.replace('#', '');
          }
        });
      }

      // 上色强度
      if (ccMix) {
        ccMix.addEventListener('input', function () {
          const pct = Number(ccMix.value);
          if (ccMixVal) ccMixVal.textContent = pct + '%';
          const c = ccPicker.getColor();
          ccPicker.setMix(pct / 100);
          if (window.fw.customColor) window.fw.customColor.apply(c.hex, pct / 100, true);
        });
      }

      // 打开弹窗
      ccOpen.addEventListener('click', function () {
        const cur = readSavedColor();
        ccSnapshot = cur ? { hex: cur.hex, mix: cur.mix } : { hex: '#c05050', mix: 0.6 };

        const startHex = cur ? cur.hex : '#c05050';
        const startMix = cur && typeof cur.mix === 'number' ? cur.mix : 0.6;
        ccPicker.setColor(startHex, startMix);
        syncHexRow(startHex, Math.round(startMix * 100));
        activateTab('wheel');

        ccModal.hidden = false;
      });

      function closeModal() {
        ccModal.hidden = true;
      }

      // 应用：写入 localStorage 并关窗
      if (ccApply) {
        ccApply.addEventListener('click', function () {
          const c = ccPicker.getColor();
          if (window.fw.customColor && window.fw.customColor.apply(c.hex, c.mix)) {
            window.fw.customColor.setEnabled(true, c.hex, c.mix);
            closeModal();
            fw.ui.alert('已应用自定义颜色。', { type: 'success' });
          } else {
            fw.ui.alert('应用失败。板式主题自带配色，无法叠加自定义颜色。', { type: 'error' });
          }
        });
      }

      // 取消：回滚到打开时的状态
      if (ccCancel) {
        ccCancel.addEventListener('click', function () {
          if (window.fw.customColor) {
            const restored = readSavedColor();
            if (restored && restored.enabled === true) {
              window.fw.customColor.apply(restored.hex, restored.mix, true);
            } else {
              window.fw.customColor.reset();
            }
          }
          closeModal();
        });
      }

      // 恢复默认：清除设置
      if (ccReset) {
        ccReset.addEventListener('click', function () {
          if (window.fw.customColor) window.fw.customColor.reset();
          ccPicker.setColor('#c05050', 0.6);
          syncHexRow('#c05050', 60);
          closeModal();
          fw.ui.alert('已恢复默认配色。', { type: 'success' });
        });
      }

      // 点遮罩关闭（等同取消）
      ccModal.addEventListener('click', function (e) {
        if (e.target === ccModal) {
          if (ccCancel) ccCancel.click();
        }
      });

      // Esc 关闭
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && !ccModal.hidden) {
          if (ccCancel) ccCancel.click();
        }
      });
    }


    // ---------- 样式插件选择 ----------
    //
    // 列出「下载中心里已启用的 CSS 插件」，选中即应用。
    //
    // 数据流：
    //   1. /api/downloads/enabled-css 拿列表（只含已启用 + 主文件是 .css）
    //   2. 填充 <select>，选中项来自当前用户的 stylePluginId
    //   3. 用户改动 → POST /api/account/update-preferences { stylePluginId }
    //   4. 成功后立即把对应 <link> 换掉（不刷新页面）

    (function bindStylePlugin() {
      const sel = el('usStylePlugin');
      if (!sel) return;

      // 记录当前已插入的样式插件 link，切换时要摘掉旧的
      let currentLink = null;

      function findLink(pluginId) {
        return document.querySelector('link[data-plugin-id="' + pluginId + '"]');
      }

      /** 把某个插件的样式应用上去；传空串则恢复默认。 */
      function applyStyle(pluginId, url) {
        // 摘掉上一个（如果和新的不是同一个）
        if (currentLink && currentLink.parentNode) {
          const oldId = currentLink.getAttribute('data-plugin-id');
          if (String(oldId) !== String(pluginId)) {
            currentLink.remove();
          }
        }

        if (!pluginId) {
          currentLink = null;
          return;
        }

        // 插件原本没启用时，plugins.js 没插过它 —— 这里补一次。
        // 已插过的直接复用，避免同一文件请求两次。
        let link = findLink(pluginId);
        if (!link && url) {
          link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = url;
          link.setAttribute('data-plugin-id', pluginId);
          document.head.appendChild(link);
        }
        if (link) link.setAttribute('data-style-active', '1');

        // 其他插件的 active 标记清掉
        document.querySelectorAll('link[data-style-active]').forEach(function (l) {
          if (l !== link) l.removeAttribute('data-style-active');
        });

        currentLink = link || null;
      }

      // 异步拉列表
      fetch('/api/downloads/enabled-css', { credentials: 'same-origin' })
        .then(function (r) {
          return r.json();
        })
        .then(function (data) {
          const plugins = (data && data.plugins) || [];

          // 记住每个 id 对应的地址，切换时要用
          const urlById = {};

          plugins.forEach(function (p) {
            const opt = document.createElement('option');
            opt.value = p.id;
            // 只显示插件名 —— 用户认的是名字，不是 id
            opt.textContent = p.name || p.id;
            sel.appendChild(opt);
            urlById[p.id] = p.url;
          });

          // 如果列表为空，把默认项改成更明确的提示
          if (!plugins.length) {
            sel.options[0].textContent = '（没有已启用的样式插件）';
            sel.disabled = true;
            return;
          }

          sel.disabled = false;

          // 回填当前选择
          const saved = (window.fw && window.fw.stylePluginId) || '';
          if (saved && urlById[saved]) {
            sel.value = saved;
          } else {
            sel.value = '';
          }

          // 初次同步：如果用户选过某个插件，确保它被标记为 active
          if (saved && urlById[saved]) {
            currentLink = findLink(saved);
            if (currentLink) currentLink.setAttribute('data-style-active', '1');
          }

          sel.addEventListener('change', async function () {
            const newId = String(sel.value || '');
            const oldId = (window.fw && window.fw.stylePluginId) || '';
            sel.disabled = true;

            try {
              const r = await fetch('/api/account/update-preferences', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stylePluginId: newId }),
              });
              const res = await r.json();

              if (r.ok && res.success) {
                if (window.fw) window.fw.stylePluginId = newId;
                applyStyle(newId, urlById[newId]);

                const name = newId
                  ? (sel.options[sel.selectedIndex] || {}).textContent || newId
                  : '';
                if (fw.ui && fw.ui.toast) {
                  fw.ui.toast(name ? '已应用样式：' + name : '已恢复默认样式', {
                    type: 'success',
                  });
                }
              } else {
                sel.value = oldId;
                fw.ui.alert('保存失败：' + ((res && res.error) || '未知错误'), {
                  type: 'error',
                });
              }
            } catch (e) {
              sel.value = oldId;
              fw.ui.alert('网络错误：' + e.message, { type: 'error' });
            } finally {
              sel.disabled = false;
            }
          });
        })
        .catch(function (e) {
          sel.options[0].textContent = '（样式列表加载失败）';
          sel.disabled = true;
          console.warn('[style-plugin] 加载失败', e);
        });
    })();


    // ---------- Tab 缩进偏好 ----------

    // 校验服务端下发的值。拆分前这句在 bindSettings 开头，只在校验
    // 合法时才信任它 —— 老账号可能存着不在候选表里的数字，直接拿去
    // 设 select.value 会选不中任何一项。
    const VALID_TAB_SIZES = [1, 2, 3, 4, 5, 6, 8, 10, 12];
    if (VALID_TAB_SIZES.indexOf(ctx.tabSize) === -1) ctx.tabSize = 2;

    const tabSizeSelect = el('usTabSize');
    if (tabSizeSelect) {
      tabSizeSelect.value = String(ctx.tabSize);
      tabSizeSelect.addEventListener('change', async function () {
        const newSize = Number(tabSizeSelect.value);
        const oldValue = ctx.tabSize;
        tabSizeSelect.disabled = true;

        try {
          const r = await fetch('/api/account/update-preferences', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tabSize: newSize }),
          });
          const res = await r.json();

          if (r.ok && res.success) {
            ctx.tabSize = newSize;
            if (window.fw.getCurrentUser && window.fw.getCurrentUser()) {
              window.fw.getCurrentUser().tab_size = ctx.tabSize;
            }
          } else {
            tabSizeSelect.value = String(oldValue);
            fw.ui.alert('保存失败：' + ((res && res.error) || '未知错误'), { type: 'error' });
          }
        } catch (e) {
          tabSizeSelect.value = String(oldValue);
          fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        } finally {
          tabSizeSelect.disabled = false;
        }
      });
    }


    // ---------- 页面框架显示 ----------
    //
    // 该设置已移除。编辑器始终按「显示框架」工作（加载完整 HTML），
    // 与原先的默认值一致，因此这里只保留数据字段，不再有 UI。
    //
    // 历史数据里如果有 show_frame = 0，现在会被忽略——不再有只编辑
    // 区段的模式。

  });
})();
