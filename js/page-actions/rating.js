// page-actions 子模块：评分面板 + 反向链接

(function() {
  'use strict';
  window.fw = window.fw || {};
  window.fw.pageActions = window.fw.pageActions || {};

  function register(ctx) {
    const fw = window.fw;
    const pagePath = ctx.pagePath;
    const esc = ctx.esc;
    const closeAllBlocks = ctx.closeAllBlocks;

    const rateBtn = document.getElementById('paRate');
    const ratePanel = document.getElementById('paRatePanel');
    const rateScoreEl = document.getElementById('paRateScore');
    const rateUpBtn = document.getElementById('paRateUp');
    const rateDownBtn = document.getElementById('paRateDown');
    const rateNoneBtn = document.getElementById('paRateNone');
    const rateRatersToggle = document.getElementById('paRateRatersToggle');
    const rateRatersBox = document.getElementById('paRateRaters');

    let rateData = null;
    let rateLoaded = false;
    let ratersOpen = false;

    function renderRate() {
      if (!rateData) { rateScoreEl.textContent = '…'; return; }

      const s = Number(rateData.score) || 0;
      rateScoreEl.textContent = s > 0 ? '+' + s : String(s);

      const my = rateData.myRating || 0;
      rateUpBtn.classList.toggle('active', my === 1);
      rateUpBtn.classList.toggle('up', my === 1);
      rateDownBtn.classList.toggle('active', my === -1);
      rateDownBtn.classList.toggle('down', my === -1);

      const raters = Array.isArray(rateData.raters) ? rateData.raters : [];
      const label = ' 为此页评分的人（' + raters.length + '）';
      rateRatersToggle.textContent = (ratersOpen ? '−' : '+') + label;

      if (!ratersOpen) return;

      if (!raters.length) {
        rateRatersBox.innerHTML = '<div class="rate-raters-empty">还没有人评分</div>';
        return;
      }

      rateRatersBox.innerHTML = raters.map(function(r) {
        const cls = r.rating > 0 ? 'up' : 'down';
        const sign = r.rating > 0 ? '+' : '';
        let nameHtml;
        if (r.username && typeof window.fw.displayName === 'function') {
          nameHtml = window.fw.displayName(r.username, r.userId);
        } else if (r.username) {
          nameHtml = esc(r.username);
        } else {
          nameHtml = '<span class="deleted-user">de-registered</span>';
        }
        return `<div class="rate-rater"><span class="rate-rater-name">${nameHtml}</span><span class="rate-rater-score ${cls}">${sign}${r.rating}</span></div>`;
      }).join('');
    }

    async function loadRateData() {
      rateScoreEl.textContent = '…';
      try {
        const r = await fetch('/api/page-ratings?path=' + encodeURIComponent(pagePath), {
          credentials: 'same-origin'
        });
        const d = await r.json();
        if (r.ok) {
          rateData = d;
          rateLoaded = true;
          renderRate();
        } else {
          rateScoreEl.textContent = '—';
        }
      } catch (e) {
        rateScoreEl.textContent = '—';
      }
    }

    rateBtn.addEventListener('click', function() {
      const willOpen = ratePanel.hidden;
      closeAllBlocks('paRatePanel');
      if (!willOpen) { ratePanel.hidden = true; return; }
      ratePanel.hidden = false;
      if (!rateLoaded) loadRateData();
      else renderRate();
    });

    function submitRating(rating) {
      const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
      if (!cu) { if (window.fw.openAuth) window.fw.openAuth('login'); return; }

      let send = rating;
      if (rateData && rateData.myRating === rating) send = 0;

      (async function() {
        try {
          const r = await fetch('/api/page-ratings', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath, rating: send })
          });
          const data = await r.json();
          if (r.ok) {
            rateData = {
              score: data.score,
              count: data.count,
              myRating: data.myRating,
              raters: data.raters
            };
            rateLoaded = true;
            renderRate();
          } else {
            fw.ui.alert('评分失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
          }
        } catch (e) {
          fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }
      })();
    }

    rateUpBtn.addEventListener('click', function() { submitRating(1); });
    rateDownBtn.addEventListener('click', function() { submitRating(-1); });
    rateNoneBtn.addEventListener('click', function() { submitRating(0); });

    rateRatersToggle.addEventListener('click', function() {
      ratersOpen = !ratersOpen;
      rateRatersBox.hidden = !ratersOpen;

      const n = rateData && Array.isArray(rateData.raters) ? rateData.raters.length : 0;
      rateRatersToggle.textContent =
        (ratersOpen ? '−' : '+') + ' 为此页评分的人（' + n + '）';

      if (ratersOpen) renderRate();
    });

    const backlinksBtn = document.getElementById('paBacklinks');
    const backlinksPanel = document.getElementById('paBacklinksPanel');
    let backlinksLoaded = false;

    function stripTags(s) {
      return String(s == null ? '' : s).replace(/<[^>]*>/g, '');
    }

    function renderBacklinks(links) {
      const head = '<div class="backlinks-title">反向链接（' + links.length + '）</div>';

      if (!links.length) {
        backlinksPanel.innerHTML = head +
          '<div class="backlinks-empty">暂无页面链接到本页</div>';
        return;
      }

      backlinksPanel.innerHTML = head +
        '<ul class="backlinks-list">' +
          links.map(function(l) {
            const p = String(l.path || '').replace(/^\//, '');
            const title = stripTags(l.title || p);
            let authorHtml = '';
            if (l.authorDeleted) {
              authorHtml = '<span class="backlink-author deleted-user">de-registered</span>';
            } else if (l.author) {
              const nameHtml = (typeof window.fw.displayName === 'function')
                ? window.fw.displayName(l.author, l.authorId)
                : esc(l.author);
              authorHtml = '<span class="backlink-author">' + nameHtml + '</span>';
            }
            return `<li><a href="/${esc(p)}"><span class="backlink-title">${esc(title)}</span>${authorHtml}</a></li>`;
          }).join('') +
        '</ul>';
    }

    backlinksBtn.addEventListener('click', function() {
      const willOpen = backlinksPanel.hidden;
      closeAllBlocks('paBacklinksPanel');
      if (!willOpen) { backlinksPanel.hidden = true; return; }
      backlinksPanel.hidden = false;
      if (backlinksLoaded) return;

      backlinksPanel.innerHTML =
        '<div class="backlinks-title">反向链接</div>' +
        '<div class="backlinks-loading">正在加载…</div>';

      (async function() {
        try {
          const r = await fetch('/api/backlinks?path=' + encodeURIComponent(pagePath), {
            credentials: 'same-origin'
          });
          const data = await r.json();
          if (!r.ok) throw new Error((data && data.error) || '加载失败');
          renderBacklinks(data.backlinks || []);
          backlinksLoaded = true;
        } catch (e) {
          backlinksPanel.innerHTML =
            '<div class="backlinks-title">反向链接</div>' +
            '<div class="backlinks-error">加载失败：' + esc(e.message) + '</div>';
        }
      })();
    });
  }

  window.fw.pageActions.rating = { register: register };
})();