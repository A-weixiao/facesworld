// 首页 SPA
// 依赖：fw.esc / sanitizeHtml / escapeAttr / showModal（core.js）、/api/pages

(function M10_spa() {
  'use strict';

  const mainNav = document.querySelector('.main-nav');
  if (!mainNav) return;

  const esc          = window.fw.esc;
  const sanitizeHtml = window.fw.sanitizeHtml;
  const escapeAttr   = window.fw.escapeAttr;

  const pages = {
    explore:  document.getElementById('page-explore'),
    world:    document.getElementById('page-world'),
    things:   document.getElementById('page-things'),
    story:    document.getElementById('page-story'),
    archives: document.getElementById('page-archives')
  };
  const links = mainNav.querySelectorAll('a');
  const valid = ['explore', 'world', 'things', 'story', 'archives'];

  function switchPage(id) {
    if (valid.indexOf(id) !== -1 && pages[id]) {
      Object.keys(pages).forEach(function(k) {
        if (pages[k]) pages[k].classList.remove('active');
      });
      pages[id].classList.add('active');
      links.forEach(function(l) {
        l.classList.remove('active');
        if (l.dataset.page === id) l.classList.add('active');
      });
      history.pushState(null, '', id === 'explore' ? '#' : '#' + id);
      return;
    }
    if (window.fw.showModal) window.fw.showModal('此内容不存在');
  }

  links.forEach(function(l) {
    l.addEventListener('click', function(e) {
      e.preventDefault();
      switchPage(this.dataset.page);
    });
  });

  window.addEventListener('hashchange', function() {
    const h = location.hash.replace('#', '');
    switchPage(h || 'explore');
  });
  if (location.hash) switchPage(location.hash.replace('#', '') || 'explore');

  // 随机卡片字符动画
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

      document.addEventListener('visibilitychange', function() {
        if (document.hidden) {
          stopAnim();
        } else {
          startAnim();
        }
      });

      startAnim();
    }

    randomCard.addEventListener('click', function(e) {
      e.preventDefault();
      this.style.display = 'none';
      stopAnim();
      if (window.fw.showModal) window.fw.showModal('此内容不存在');
    });
  }

  // 站点统计
  (function loadStats() {
    const el = document.getElementById('homeStats');
    if (!el) return;

    fetch('/api/site-stats')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (s) {
        if (!s) return;
        const parts = [];
        parts.push('<span><strong>' + s.pages + '</strong>个页面</span>');
        parts.push('<span><strong>' + s.users + '</strong>位用户</span>');
        parts.push('<span><strong>' + s.comments + '</strong>条评论</span>');
        parts.push('<span><strong>' + s.themes + '</strong>个板式</span>');
        el.innerHTML = parts.join('<span>·</span>');
        el.hidden = false;
      })
      .catch(function () {});
  })();

  // 加载"新增"列表
  function loadNew() {
    fetch('/api/pages')
      .then(function(r) { return r.json(); })
      .then(function(resp) {
        const data = resp && Array.isArray(resp.pages) ? resp.pages : [];
        function makeFilter(tag) {
          return function(p) {
            if (!Array.isArray(p.tags)) return false;
            return p.tags.indexOf(tag) !== -1
              && p.tags.indexOf('管理') === -1
              && p.tags.indexOf('功能') === -1
              && p.tags.indexOf('总览') === -1;
          };
        }

        const cats = [
          { id: 'new-region-list', filter: makeFilter('区域') },
          { id: 'new-entity-list', filter: makeFilter('生物') },
          { id: 'new-object-list', filter: makeFilter('物品') },
          { id: 'new-story-list',  filter: makeFilter('故事') }
        ];
        cats.forEach(function(cat) {
          const ul = document.getElementById(cat.id);
          if (!ul) return;
          const items = data.filter(cat.filter).sort(function(a, b) {
            return (b.date || '').localeCompare(a.date || '');
          }).slice(0, 6);
          ul.innerHTML = items.length ? items.map(function(p) {
            return '<li><a href="' + escapeAttr(p.path) + '">' + sanitizeHtml(p.title) + '</a></li>';
          }).join('') : '<li class="placeholder-empty">—尚无数据—</li>';
        });
      })
      .catch(function(e) { console.error('[fw] pages.json 加载失败:', e); });
  }
  loadNew();

  // 精品区占位切换
  document.querySelectorAll('.featured-item').forEach(function(item) {
    const content     = item.querySelector('.featured-content');
    const placeholder = item.querySelector('.placeholder-empty');
    const title       = item.querySelector('.featured-title');
    const excerpt     = item.querySelector('.featured-excerpt');
    if (!content || !placeholder || !title || !excerpt) return;
    const hasData = (title.textContent.trim() || excerpt.textContent.trim());
    if (hasData) {
      content.classList.add('has-data');
      placeholder.classList.add('hidden');
    } else {
      content.classList.remove('has-data');
      placeholder.classList.remove('hidden');
    }
  });
})();