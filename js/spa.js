// 首页 SPA
// 依赖：fw.esc / fw.sanitizeHtml / fw.escapeAttr / fw.showModal（core.js），
//       /api/page
//
// 职责：
//   主导航的标签页切换
//   随机卡片字符动画
//   站点统计加载
//   "新增"列表加载
//   精品区占位切换

(function M10_spa() {
  'use strict';

  const mainNav = document.querySelector('.main-nav');
  if (!mainNav) return;

  const sanitizeHtml = window.fw.sanitizeHtml;
  const escapeAttr = window.fw.escapeAttr;

  const pages = {
    explore: document.getElementById('page-explore'),
    world: document.getElementById('page-world'),
    things: document.getElementById('page-things'),
    story: document.getElementById('page-story'),
    archives: document.getElementById('page-archives'),
  };
  const links = mainNav.querySelectorAll('a');
  const valid = ['explore', 'world', 'things', 'story', 'archives'];

  // ============================================================
  // 标签页切换
  // ============================================================
  //
  // 导航里有两块绝对定位的滑动指示条（见 index.html）：
  //   .nav-ind-active  选中条，颜色 --nav-active-bg
  //   .nav-ind-hover   悬浮条，颜色 --nav-hover-bg
  //
  // 悬浮条的状态机（一次只处于一种）：
  //   hidden  不在导航里显示
  //   circle  刚从导航外移入，正在以鼠标位置为圆心做圆形淡入
  //   sliding 已落在某个标签上，或正从旧标签滑向新标签
  //
  // 移入：从导航外进入未选中标签，立即圆形淡入（与最初版本一致）。
  // 内部移动：指针从一个标签移到另一个未选中标签时，用 hoverIntent 的
  //   做法判断「鼠标是不是停下来了」——每 100ms 采样一次指针位置，若
  //   与上次采样相比移动不足 6px，就认为指针已放缓 / 停住，开始滑动；
  //   否则继续采样。这样快速划过中途标签时不会误触发，停住后的触发
  //   延迟在 0~100ms 之间，且对手停住时的轻微抖动不敏感。
  //   （参考：Brian Cherne 的 jQuery hoverIntent，interval=100、
  //   sensitivity=6，本文件按其 compare 逻辑用原生事件重写。）
  // 移出：无论当前是 circle / sliding，都冻结当前位置后让 opacity 与
  //   clip-path 同时过渡回 0（圆形收缩回鼠标最后位置），保证淡出一定
  //   播放，且滑动途中移出不会先跳到目标位置。
  // 点击 / 触屏：选中条滑到新标签并做宽度回弹；悬浮条立即隐藏（先关
  //   过渡再归零，不会向左或向右出现任何位移动画）。

  const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const SLIDE_MS = 340;
  const FADE_MS = 380;
  const EASE = 'cubic-bezier(0.22, 0.61, 0.36, 1)';
  const FADE_EASE = 'cubic-bezier(0.4, 0, 0.2, 1)';
  // hoverIntent 的两个默认参数：采样间隔（ms）与「算停住」的位移阈值（px）
  const HOVER_INTERVAL = 100;
  const HOVER_SENSITIVITY = 6;

  const indHover = mainNav.querySelector('.nav-ind-hover');
  const indActive = mainNav.querySelector('.nav-ind-active');
  const linkList = Array.prototype.slice.call(links);

  let stopRandomAnimation = function () {};
  let hoverPollTimer = null;
  let hoverPollTarget = null;
  let hoverPollX = 0;
  let hoverPollY = 0;
  let hoverFadeTimer = null;
  let hoverState = 'hidden';
  let hoveredLink = null;
  let hoverTarget = null;
  // 指针在导航内最后的位置（用于移出时朝该点收缩）
  let hoverPos = { x: 0, y: 0 };
  // 圆形淡入 / 收缩时圆心相对悬浮条自身盒子的坐标（分隔线判定用）
  let hoverCircleCenter = null;
  let currentId = 'explore';

  function findLink(id) {
    for (let i = 0; i < linkList.length; i++) {
      if (linkList[i].dataset.page === id) return linkList[i];
    }
    return null;
  }

  function setActiveLinkClass(id) {
    links.forEach(function (l) {
      l.classList.remove('active');
      if (l.dataset.page === id) l.classList.add('active');
    });
  }

  function cancelPulse(bar) {
    if (bar && bar._pulseAnim) {
      bar._pulseAnim.forEach(function (a) {
        try { a.cancel(); } catch (e) { /* ignore */ }
      });
      bar._pulseAnim = [];
    }
  }

  function stopHoverPoll() {
    if (hoverPollTimer) {
      clearTimeout(hoverPollTimer);
      hoverPollTimer = null;
    }
    hoverPollTarget = null;
  }

  function clearHoverFadeTimer() {
    if (hoverFadeTimer) {
      clearTimeout(hoverFadeTimer);
      hoverFadeTimer = null;
    }
  }

  // 圆形淡入 / 收缩用：覆盖整格所需半径
  function coverRadius(w, h, x, y) {
    return Math.ceil(
      Math.max(
        Math.hypot(x, y),
        Math.hypot(w - x, y),
        Math.hypot(x, h - y),
        Math.hypot(w - x, h - y),
      ),
    );
  }

  function setHoveredClass(link) {
    if (hoveredLink && hoveredLink !== link) hoveredLink.classList.remove('nav-hovered');
    hoveredLink = link;
    if (link) link.classList.add('nav-hovered');
  }

  // 悬浮条从鼠标进入位置圆形淡入（整条先落到目标标签上）
  function showHoverCircle(link, clientX, clientY) {
    if (!indHover) return;
    clearHoverFadeTimer();
    const r = link.getBoundingClientRect();
    const navR = mainNav.getBoundingClientRect();
    // 指示条相对 .main-nav 的 padding box 定位（border 1px 之外才是内容区），
    // 减 1px 才能让最左侧 / 最右侧的指示条贴到导航内边缘。
    const left = r.left - navR.left - 1;
    const width = r.width;
    const x = Math.min(Math.max(clientX - r.left, 0), r.width);
    const y = Math.min(Math.max(clientY - r.top, 0), r.height);
    hoverCircleCenter = { x: x, y: y };
    const radius = coverRadius(r.width, r.height, x, y);
    cancelPulse(indHover);
    indHover.style.transition = 'none';
    indHover.style.left = left + 'px';
    indHover.style.width = width + 'px';
    indHover.style.clipPath = 'circle(0px at ' + x + 'px ' + y + 'px)';
    indHover.classList.add('is-visible');
    void indHover.offsetWidth;
    indHover.style.transition = '';
    indHover.style.clipPath = 'circle(' + radius + 'px at ' + x + 'px ' + y + 'px)';
  }

  // 把指示条放到某个标签上；默认带滑动 + 宽度回弹，instant 时直接落位。
  function setIndicator(bar, link, opts) {
    if (!bar || !link) return;
    opts = opts || {};
    if (bar === indHover) clearHoverFadeTimer();
    const r = link.getBoundingClientRect();
    const navR = mainNav.getBoundingClientRect();
    // 同上：贴齐标签格（也就是导航内边缘），不再内缩。
    const left = r.left - navR.left - 1;
    const width = r.width;

    cancelPulse(bar);

    if (reduceMotion || opts.instant) {
      bar.style.transition = 'none';
      bar.style.left = left + 'px';
      bar.style.width = width + 'px';
      if (bar === indHover) bar.style.clipPath = 'none';
      void bar.offsetWidth;
      bar.style.transition = '';
      bar.classList.add('is-visible');
      return;
    }

    // 起点取「此刻实际渲染到哪」：正在滑 / 正在淡出时从当前位置继续，
    // 不会跳回上一次的目标位置。0 是合法值，不能用 || 兜底。
    const cs = getComputedStyle(bar);
    const parsedLeft = parseFloat(cs.left);
    const parsedWidth = parseFloat(cs.width);
    const fromLeft = isFinite(parsedLeft) ? parsedLeft : left;
    const fromWidth = isFinite(parsedWidth) ? parsedWidth : width;
    const stretch = Math.max(18, Math.min(46, Math.round(width * 0.22)));
    const canPulse = typeof bar.animate === 'function';

    // 滑动全程是整块矩形：悬浮条把圆形裁剪清成 none。
    bar.style.transition = 'none';
    bar.style.left = fromLeft + 'px';
    bar.style.width = fromWidth + 'px';
    if (bar === indHover) bar.style.clipPath = 'none';
    void bar.offsetWidth;

    bar.style.transition =
      'left ' + SLIDE_MS + 'ms ' + EASE +
      (canPulse ? '' : ', width ' + SLIDE_MS + 'ms ' + EASE) +
      ', opacity 0.18s linear';
    bar.style.left = left + 'px';
    bar.style.width = width + 'px';
    bar.classList.add('is-visible');

    if (canPulse) {
      const pulse = bar.animate(
        [
          { width: fromWidth + 'px' },
          { width: width + stretch + 'px', offset: 0.42 },
          { width: width + 'px' },
        ],
        { duration: SLIDE_MS, easing: EASE, fill: 'none' },
      );
      bar._pulseAnim = [pulse];
    }
  }

  // 淡出悬浮条：先冻结此刻的 left / width（滑动途中也不跳），再让
  // opacity 与 clip-path 用显式内联过渡同时走完。不依赖 CSS 规则或
  // 浏览器对 transition 重置的时序，所以任何状态下淡出都会播放。
  function fadeOutHoverBar() {
    if (!indHover) return;
    cancelPulse(indHover);
    const cs = getComputedStyle(indHover);
    const curLeft = parseFloat(cs.left);
    const curWidth = parseFloat(cs.width);
    let startR = 1500;
    const m = /^circle\(([\d.]+)px/.exec(cs.clipPath || '');
    if (m) startR = parseFloat(m[1]);

    indHover.style.transition = 'none';
    if (isFinite(curLeft)) indHover.style.left = curLeft + 'px';
    if (isFinite(curWidth)) indHover.style.width = curWidth + 'px';
    void indHover.offsetWidth;

    // 冻结后重新量取位置，圆心换算为相对当前盒子的坐标
    const r = indHover.getBoundingClientRect();
    const cx = hoverPos.x - r.left;
    const cy = hoverPos.y - r.top;
    hoverCircleCenter = { x: cx, y: cy };

    indHover.style.clipPath = 'circle(' + startR + 'px at ' + cx + 'px ' + cy + 'px)';
    void indHover.offsetWidth;
    indHover.style.transition =
      'opacity ' + FADE_MS + 'ms ' + FADE_EASE + ', clip-path ' + FADE_MS + 'ms ' + FADE_EASE;
    indHover.style.clipPath = 'circle(0px at ' + cx + 'px ' + cy + 'px)';
    indHover.classList.remove('is-visible');

    clearHoverFadeTimer();
    hoverFadeTimer = setTimeout(function () {
      hoverFadeTimer = null;
      if (hoverState !== 'hidden') return;
      indHover.style.transition = 'none';
      indHover.style.left = '0px';
      indHover.style.width = '0px';
      indHover.style.clipPath = '';
      void indHover.offsetWidth;
      indHover.style.transition = '';
    }, FADE_MS + 80);
  }

  function hideHoverBar() {
    if (!indHover) return;
    stopHoverPoll();
    setHoveredClass(null);
    if (hoverState === 'hidden') return;
    hoverState = 'hidden';
    hoverTarget = null;
    if (reduceMotion) {
      clearHoverFadeTimer();
      cancelPulse(indHover);
      indHover.style.transition = 'none';
      indHover.style.left = '0px';
      indHover.style.width = '0px';
      indHover.style.clipPath = '';
      indHover.classList.remove('is-visible');
      void indHover.offsetWidth;
      indHover.style.transition = '';
      return;
    }
    fadeOutHoverBar();
  }

  // 真正把悬浮条滑到某个标签（由采样判定指针放缓后触发）
  function slideHoverBarTo(link) {
    if (!indHover || !link) return;
    if (link.classList.contains('active')) { hideHoverBar(); return; }
    setHoveredClass(link);
    hoverTarget = link;
    hoverState = 'sliding';
    setIndicator(indHover, link);
  }

  // hoverIntent 式采样：每 HOVER_INTERVAL 比较一次指针位移，
  // 位移小于 HOVER_SENSITIVITY 视为停住，否则更新基准继续等。
  function pollHover() {
    hoverPollTimer = null;
    const link = hoverPollTarget;
    if (!link) return;
    const dx = hoverPos.x - hoverPollX;
    const dy = hoverPos.y - hoverPollY;
    if (Math.hypot(dx, dy) < HOVER_SENSITIVITY) {
      hoverPollTarget = null;
      slideHoverBarTo(link);
      return;
    }
    hoverPollX = hoverPos.x;
    hoverPollY = hoverPos.y;
    hoverPollTimer = setTimeout(pollHover, HOVER_INTERVAL);
  }

  function startHoverPoll(link) {
    stopHoverPoll();
    hoverPollTarget = link;
    hoverPollX = hoverPos.x;
    hoverPollY = hoverPos.y;
    hoverPollTimer = setTimeout(pollHover, HOVER_INTERVAL);
  }

  // 指针进入某个标签（从导航外或从另一个标签）
  function enterLink(link, clientX, clientY) {
    if (typeof clientX === 'number') hoverPos = { x: clientX, y: clientY };
    if (link.classList.contains('active')) {
      stopHoverPoll();
      // 已选中的标签不显示悬浮条；若悬浮条还显示在别处，让它淡出退场
      if (hoverState !== 'hidden') hideHoverBar();
      return;
    }
    if (reduceMotion) {
      stopHoverPoll();
      slideHoverBarTo(link);
      return;
    }
    // 从导航外进入（悬浮条不在显示）：立即圆形淡入
    if (hoverState === 'hidden') {
      stopHoverPoll();
      hoverState = 'circle';
      hoverTarget = link;
      setHoveredClass(link);
      showHoverCircle(link, clientX, clientY);
      return;
    }
    // 指针回到了悬浮条当前所在 / 正在淡入的标签：取消待触发的滑动
    if (hoverTarget === link) {
      stopHoverPoll();
      return;
    }
    // 从当前标签移到另一个标签：开始采样，等指针放缓 / 停住再滑
    startHoverPoll(link);
  }

  function onActiveChange(oldId, newId, opts) {
    opts = opts || {};
    const oldLink = oldId ? findLink(oldId) : null;
    const newLink = newId ? findLink(newId) : null;
    if (opts.animate && oldLink !== newLink) {
      setIndicator(indActive, newLink);
      // 选中后悬浮条立即消失：先关过渡再归零，避免出现任何位移动画
      stopHoverPoll();
      clearHoverFadeTimer();
      setHoveredClass(null);
      hoverState = 'hidden';
      hoverTarget = null;
      hoverCircleCenter = null;
      if (indHover) {
        cancelPulse(indHover);
        indHover.classList.remove('is-visible');
        indHover.style.transition = 'none';
        indHover.style.left = '0px';
        indHover.style.width = '0px';
        indHover.style.clipPath = '';
        void indHover.offsetWidth;
        indHover.style.transition = '';
      }
    } else if (opts.instant) {
      setIndicator(indActive, newLink, { instant: true });
    }
  }

  function switchPage(id, opts) {
    opts = opts || {};
    if (valid.indexOf(id) !== -1 && pages[id]) {
      const oldId = currentId;
      if (id === oldId) {
        if (opts.animate) onActiveChange(oldId, id, { animate: true });
        return;
      }
      Object.keys(pages).forEach(function (k) {
        if (pages[k]) pages[k].classList.remove('active');
      });
      pages[id].classList.add('active');
      setActiveLinkClass(id);
      currentId = id;
      onActiveChange(oldId, id, opts);
      history.pushState(null, '', id === 'explore' ? '#' : '#' + id);
      return;
    }
    if (window.fw.showModal) window.fw.showModal('此内容不存在');
  }

  // 初始状态：按 location.hash 选中对应视图，选中条直接落位
  if (location.hash) {
    const h = location.hash.replace('#', '');
    if (valid.indexOf(h) !== -1 && pages[h]) currentId = h;
  }
  Object.keys(pages).forEach(function (k) {
    if (pages[k]) pages[k].classList.toggle('active', k === currentId);
  });
  setActiveLinkClass(currentId);

  function initActiveBar() {
    setIndicator(indActive, findLink(currentId), { instant: true });
    updateCoveredLines();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initActiveBar);
  } else {
    window.setTimeout(initActiveBar, 0);
  }
  window.addEventListener('load', initActiveBar);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      setIndicator(indActive, findLink(currentId), { instant: true });
      updateCoveredLines();
    });
  }
  window.addEventListener('resize', function () {
    setIndicator(indActive, findLink(currentId), { instant: true });
    if (hoverState === 'sliding' && hoveredLink) setIndicator(indHover, hoveredLink, { instant: true });
    else if (hoverState === 'circle' && hoveredLink) showHoverCircle(hoveredLink, hoverPos.x, hoverPos.y);
    updateCoveredLines();
  });

  // ------------------------------------------------------------
  // 分隔线：每帧看两块指示条的实际矩形有没有碰到线
  // ------------------------------------------------------------
  //
  // 每个标签的 ::before 在 left 边界（x = r.left），::after 在 right
  // 边界（x = r.right）。相邻两项共用一条边界。指示条铺满标签格，
  // [left, right] 与线的 x 相交（留 0.5px 容差）即认为颜色碰到了线。
  // 覆盖结果拆成两个类：
  //   .nav-line-left-covered  → 本项左边的线（本项 ::before 与上一项 ::after）
  //   .nav-line-right-covered → 本项右边的线（本项 ::after 与下一项 ::before）
  //
  // 圆形淡入 / 淡出时，只有圆的半径真正够到线（圆心到线段的最短距离）
  // 才算碰到；滑动 / 停住时指示条是矩形，按矩形相交算。
  const lineState = new Map();
  let coverRaf = null;
  let coverUntil = 0;

  // 线段（竖线 x，y 从 y0 到 y1）是否被某个色块碰到
  function lineTouched(x, y0, y1, bar) {
    if (bar.circle) {
      const c = bar.circle;
      const dx = Math.abs(c.x - x);
      const dy = c.y < y0 ? y0 - c.y : c.y > y1 ? c.y - y1 : 0;
      return Math.hypot(dx, dy) <= c.r + 0.5;
    }
    return x >= bar.left - 0.5 && x <= bar.right + 0.5;
  }

  function updateCoveredLines() {
    const navR = mainNav.getBoundingClientRect();
    const bars = [];
    if (indActive && indActive.classList.contains('is-visible')) {
      const ar = indActive.getBoundingClientRect();
      bars.push({ left: ar.left - navR.left, right: ar.right - navR.left, circle: null });
    }
    if (indHover && indHover.classList.contains('is-visible')) {
      const hr = indHover.getBoundingClientRect();
      let circle = null;
      if (hoverCircleCenter) {
        const hs = getComputedStyle(indHover);
        const m = /^circle\(([\d.]+)px/.exec(hs.clipPath || '');
        if (m) {
          const rad = parseFloat(m[1]);
          if (rad < 1200) {
            circle = {
              r: rad,
              x: hr.left - navR.left + hoverCircleCenter.x,
              y: hr.top - navR.top + hoverCircleCenter.y,
            };
          }
        }
      }
      bars.push({ left: hr.left - navR.left, right: hr.right - navR.left, circle: circle });
    }
    linkList.forEach(function (l) {
      const r = l.getBoundingClientRect();
      const y0 = r.top - navR.top + r.height * 0.2;
      const y1 = r.top - navR.top + r.height * 0.8;
      const leftX = r.left - navR.left;
      const rightX = r.right - navR.left;
      let leftCovered = false;
      let rightCovered = false;
      for (let i = 0; i < bars.length; i++) {
        if (lineTouched(leftX, y0, y1, bars[i])) leftCovered = true;
        if (lineTouched(rightX, y0, y1, bars[i])) rightCovered = true;
      }
      const prev = lineState.get(l) || { left: false, right: false };
      if (prev.left !== leftCovered) {
        prev.left = leftCovered;
        l.classList.toggle('nav-line-left-covered', leftCovered);
      }
      if (prev.right !== rightCovered) {
        prev.right = rightCovered;
        l.classList.toggle('nav-line-right-covered', rightCovered);
      }
      lineState.set(l, prev);
    });
  }

  function tickCover() {
    coverRaf = null;
    updateCoveredLines();
    // 动画有界：只在一段滑动 / 淡入 / 淡出的时间窗口内逐帧检查，
    // 窗口结束后自动停止，不做常驻 rAF。
    if (performance.now() < coverUntil) {
      coverRaf = requestAnimationFrame(tickCover);
    }
  }

  function startCoverLoop() {
    coverUntil = Math.max(coverUntil, performance.now() + 900);
    if (coverRaf === null) coverRaf = requestAnimationFrame(tickCover);
  }

  links.forEach(function (l) {
    l.addEventListener('pointerenter', function (e) {
      if (e.pointerType === 'touch') return;
      enterLink(l, e.clientX, e.clientY);
      startCoverLoop();
    });
    l.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch') return;
      hoverPos = { x: e.clientX, y: e.clientY };
    });
    l.addEventListener('click', function (e) {
      e.preventDefault();
      switchPage(l.dataset.page, { animate: true });
      startCoverLoop();
    });
  });

  mainNav.addEventListener('pointerleave', function (e) {
    if (e.pointerType === 'touch') return;
    hoverPos = { x: e.clientX, y: e.clientY };
    hideHoverBar();
    startCoverLoop();
  });

  window.addEventListener('hashchange', function () {
    const h = location.hash.replace('#', '');
    switchPage(h || 'explore', { animate: true });
    startCoverLoop();
  });
  // ============================================================
  // 随机卡片字符动画
  // ============================================================
  //
  // 仅在元素可见时播放。页面切换为隐藏时暂停，恢复可见时继续。
  // 帧率通过 requestAnimationFrame 与 ANIM_INTERVAL 双重控制。
  const randomCard = document.getElementById('randomCard');
  if (randomCard) {
    const l1 = document.getElementById('randomCard1');
    const l2 = document.getElementById('randomCard2');

    let rafId = null;
    let lastUpdate = 0;
    const ANIM_INTERVAL = 100;

    function stopAnim() {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    }
    stopRandomAnimation = stopAnim;

    if (l1 && l2) {
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz,.?;!@#$%^&*()_-+=[]{}';

      function randStr() {
        let s = '';
        for (let i = 0; i < 12; i++) s += chars[Math.floor(Math.random() * chars.length)];
        return s;
      }

      function tick(now) {
        if (document.hidden || randomCard.style.display === 'none') {
          rafId = null;
          return;
        }
        if (now - lastUpdate >= ANIM_INTERVAL) {
          l1.textContent = randStr();
          l2.textContent = randStr();
          lastUpdate = now;
        }
        rafId = requestAnimationFrame(tick);
      }

      function startAnim() {
        if (rafId !== null) return;
        lastUpdate = performance.now();
        rafId = requestAnimationFrame(tick);
      }

      l1.textContent = randStr();
      l2.textContent = randStr();

      document.addEventListener('visibilitychange', function () {
        if (document.hidden) {
          stopAnim();
        } else {
          startAnim();
        }
      });

      startAnim();
    }

    // 点击后隐藏卡片并提示"此内容不存在"。
    // 该卡片为未实现的占位入口。
    randomCard.addEventListener('click', function (e) {
      e.preventDefault();
      this.style.display = 'none';
      stopAnim();
      if (window.fw.showModal) window.fw.showModal('此内容不存在');
    });
  }

  // ============================================================
  // "新增"列表
  // ============================================================
  //
  // 按标签分类展示最近的页面。管理 / 功能 / 总览类标签不计入。

  function loadNew() {
    return window.fw
      .fetchWithFallback('/api/page', '/json/pages.json')
      .then(function (res) {
        if (!res.ok) return;
        const data = res.isFallback
          ? res.data
          : res.data && Array.isArray(res.data.pages)
            ? res.data.pages
            : [];

        function makeFilter(tag) {
          return function (p) {
            if (!Array.isArray(p.tags)) return false;
            return (
              p.tags.indexOf(tag) !== -1 &&
              p.tags.indexOf('管理') === -1 &&
              p.tags.indexOf('功能') === -1 &&
              p.tags.indexOf('总览') === -1
            );
          };
        }

        const cats = [
          { id: 'new-region-list', filter: makeFilter('区域') },
          { id: 'new-entity-list', filter: makeFilter('生物') },
          { id: 'new-object-list', filter: makeFilter('物品') },
          { id: 'new-story-list', filter: makeFilter('故事') },
        ];
        cats.forEach(function (cat) {
          const ul = document.getElementById(cat.id);
          if (!ul) return;
          const items = data
            .filter(cat.filter)
            .sort(function (a, b) {
              return (b.date || '').localeCompare(a.date || '');
            })
            .slice(0, 6);
          ul.innerHTML = items.length
            ? items
                .map(function (p) {
                  return (
                    '<li><a href="' +
                    escapeAttr(p.path) +
                    '">' +
                    sanitizeHtml(p.title) +
                    '</a></li>'
                  );
                })
                .join('')
            : '<li class="placeholder-empty">—尚无数据—</li>';
        });
      })
      .catch(function (e) {
        console.error('[spa] pages.json 加载失败:', e);
      });
  }
  // 首屏闸门：等「新增」四个列表填充完再放行（首页首屏内容）。
  const newTask = loadNew();
  if (typeof window.fw.bootTask === 'function') {
    window.fw.bootTask(newTask);
  }

  // ============================================================
  // 精品区占位切换
  // ============================================================
  //
  // 精品条目内容为空时显示占位文字。内容非空时隐藏占位。
  document.querySelectorAll('.featured-item').forEach(function (item) {
    const content = item.querySelector('.featured-content');
    const placeholder = item.querySelector('.placeholder-empty');
    const title = item.querySelector('.featured-title');
    const excerpt = item.querySelector('.featured-excerpt');
    if (!content || !placeholder || !title || !excerpt) return;
    const hasData = title.textContent.trim() || excerpt.textContent.trim();
    if (hasData) {
      content.classList.add('has-data');
      placeholder.classList.add('hidden');
    } else {
      content.classList.remove('has-data');
      placeholder.classList.remove('hidden');
    }
  });

  window.addEventListener('fw:page-leave', function () {
    stopHoverPoll();
    clearHoverFadeTimer();
    stopRandomAnimation();
    if (coverRaf !== null) {
      cancelAnimationFrame(coverRaf);
      coverRaf = null;
    }
    cancelPulse(indHover);
    cancelPulse(indActive);
  });
})();
