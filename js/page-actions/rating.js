// 子模块：评分面板与反向链接
// 挂载于 window.fw.pageActions.rating
// 依赖 ctx：pagePath / esc / closeAllBlocks
// 说明：草稿页无评分按钮，初始化时整体跳过评分部分，
//       反向链接部分仍初始化

(function () {
  'use strict';
  window.fw = window.fw || {};
  window.fw.pageActions = window.fw.pageActions || {};

  function register(ctx) {
    const fw = window.fw;
    const pagePath = ctx.pagePath;
    const esc = ctx.esc;
    const closeAllBlocks = ctx.closeAllBlocks;

    // 草稿页无评分按钮。评分模块整体跳过，反向链接仍初始化。
    const _rateBtnProbe = document.getElementById('paRate');
    if (!_rateBtnProbe) {
      initBacklinks();
      return;
    }

    const rateBtn = _rateBtnProbe;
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
      if (!rateData) {
        rateScoreEl.textContent = '…';
        return;
      }
      // 注意：不在这里触发 fw-pop —— renderRate 每次数据刷新都会跑，
      // 只有用户点击评分那一刻才该弹。弹的时机放在 submitRating 成功后。

      const s = Number(rateData.score) || 0;
      const count = Number(rateData.count) || 0;

      // 无人评分时显示"无"，否则显示带符号的总分
      if (count === 0) {
        rateScoreEl.textContent = '无';
      } else {
        rateScoreEl.textContent = s > 0 ? '+' + s : String(s);
      }

      // myRating 语义：null 未评 / 1 / 0 / -1
      const my = rateData.myRating;
      rateUpBtn.classList.toggle('active', my === 1);
      rateUpBtn.classList.toggle('up', my === 1);
      rateDownBtn.classList.toggle('active', my === -1);
      rateDownBtn.classList.toggle('down', my === -1);
      rateNoneBtn.classList.toggle('active', my === 0);

      const raters = Array.isArray(rateData.raters) ? rateData.raters : [];
      const label = ' 为此页评分的人（' + raters.length + '）';
      rateRatersToggle.textContent = (ratersOpen ? '−' : '+') + label;

      if (!ratersOpen) return;

      if (!raters.length) {
        rateRatersBox.innerHTML = '<div class="rate-raters-empty">还没有人评分</div>';
        return;
      }

      rateRatersBox.innerHTML = raters
        .map(function (r) {
          let cls, display;
          if (r.rating === 1) {
            cls = 'up';
            display = '+1';
          } else if (r.rating === -1) {
            cls = 'down';
            display = '-1';
          } else {
            cls = 'neutral';
            // 显示 0 而不是 ✕。
            //
            // 0 是一个真实评分（「中立」），不是「没有评分」。用 ✕ 会让人
            // 读成"取消"或"删除"，与 +1 / -1 并列时语义也不对齐 —— 那两个
            // 显示的是数值，这个也该显示数值。
            //
            // 按钮上的 ✕ 不变：那是「清空我的评分」这个动作，用叉号是对的。
            display = '0';
          }

          let nameHtml;
          if (r.username && typeof window.fw.displayName === 'function') {
            nameHtml = window.fw.displayName(r.username, r.userId);
          } else if (r.username) {
            nameHtml = esc(r.username);
          } else {
            nameHtml = '<span class="deleted-user">de-registered</span>';
          }
          return `<div class="rate-rater"><span class="rate-rater-name">${nameHtml}</span><span class="rate-rater-score ${cls}">${display}</span></div>`;
        })
        .join('');
    }

    async function loadRateData() {
      rateScoreEl.textContent = '…';
      try {
        const r = await fetch('/api/page/ratings?path=' + encodeURIComponent(pagePath), {
          credentials: 'same-origin',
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

    rateBtn.addEventListener('click', function () {
      const willOpen = ratePanel.hidden;
      closeAllBlocks('paRatePanel');
      if (!willOpen) {
        ratePanel.hidden = true;
        return;
      }
      ratePanel.hidden = false;
      if (!rateLoaded) loadRateData();
      else renderRate();
    });

    function submitRating(rating) {
      const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
      if (!cu) {
        if (window.fw.openAuth) window.fw.openAuth('login');
        return;
      }

      // 已选中同一评分时点击视为取消（发送 null）。
      // 未选中时发送对应值（1 / 0 / -1 均为有效评分）。
      const send = rateData && rateData.myRating === rating ? null : rating;

      (async function () {
        try {
          const r = await fetch('/api/page/ratings', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pagePath, rating: send }),
          });
          const data = await r.json();
          if (r.ok) {
            rateData = {
              score: data.score,
              count: data.count,
              myRating: data.myRating,
              raters: data.raters,
            };
            rateLoaded = true;
            renderRate();
            // 评分生效后让对应按钮弹一下（取消评分时 send 为 null，不弹）
            if (send !== null) {
              const popBtn =
                send === 1 ? rateUpBtn : send === -1 ? rateDownBtn : rateNoneBtn;
              if (popBtn && fw.util && fw.util.replayAnim) {
                fw.util.replayAnim(popBtn, 'fw-pop');
              }
            }
          } else {
            fw.ui.alert('评分失败：' + ((data && data.error) || '未知错误'), { type: 'error' });
          }
        } catch (e) {
          fw.ui.alert('网络错误：' + e.message, { type: 'error' });
        }
      })();
    }

    rateUpBtn.addEventListener('click', function () {
      submitRating(1);
    });
    rateDownBtn.addEventListener('click', function () {
      submitRating(-1);
    });
    rateNoneBtn.addEventListener('click', function () {
      submitRating(0);
    });

    rateRatersToggle.addEventListener('click', function () {
      ratersOpen = !ratersOpen;
      rateRatersBox.hidden = !ratersOpen;

      const n = rateData && Array.isArray(rateData.raters) ? rateData.raters.length : 0;
      rateRatersToggle.textContent = (ratersOpen ? '−' : '+') + ' 为此页评分的人（' + n + '）';

      if (ratersOpen) renderRate();
    });

    function initBacklinks() {
      const backlinksBtn = document.getElementById('paBacklinks');
      const backlinksPanel = document.getElementById('paBacklinksPanel');
      if (!backlinksBtn || !backlinksPanel) return;
      let backlinksLoaded = false;

      function renderBacklinks(links) {
        const head = '<div class="backlinks-title">反向链接（' + links.length + '）</div>';

        if (!links.length) {
          backlinksPanel.innerHTML = head + '<div class="backlinks-empty">暂无页面链接到本页</div>';
          return;
        }

        backlinksPanel.innerHTML =
          head +
          '<ul class="backlinks-list">' +
          links
            .map(function (l) {
              const p = String(l.path || '').replace(/^\//, '');
              const title = fw.util.stripHtml(l.title || p);
              let authorHtml = '';
              if (l.authorDeleted) {
                authorHtml = '<span class="backlink-author deleted-user">de-registered</span>';
              } else if (l.author) {
                const nameHtml =
                  typeof window.fw.displayName === 'function'
                    ? window.fw.displayName(l.author, l.authorId)
                    : esc(l.author);
                authorHtml = '<span class="backlink-author">' + nameHtml + '</span>';
              }
              return `<li><a href="/${esc(p)}"><span class="backlink-title">${esc(title)}</span>${authorHtml}</a></li>`;
            })
            .join('') +
          '</ul>';
      }

      backlinksBtn.addEventListener('click', function () {
        const willOpen = backlinksPanel.hidden;
        closeAllBlocks('paBacklinksPanel');
        if (!willOpen) {
          backlinksPanel.hidden = true;
          return;
        }
        backlinksPanel.hidden = false;
        if (backlinksLoaded) return;

        backlinksPanel.innerHTML =
          '<div class="backlinks-title">反向链接</div>' +
          '<div class="backlinks-loading">正在加载…</div>';

        (async function () {
          try {
            const res = await window.fw.fetchWithFallback(
              '/api/search/backlinks?path=' + encodeURIComponent(pagePath),
              '/json/backlinks.json',
            );
            if (!res.ok) throw new Error('加载失败');

            let links = [];
            if (res.isFallback) {
              // 镜像文件是一个 Object，key 为页面 path
              const targetKey = '/' + pagePath.replace(/^\//, '');
              links = res.data[targetKey] || [];
            } else {
              links = res.data.backlinks || [];
            }

            renderBacklinks(links);
            backlinksLoaded = true;
          } catch (e) {
            backlinksPanel.innerHTML =
              '<div class="backlinks-title">反向链接</div>' +
              '<div class="backlinks-error">加载失败：' +
              esc(e.message) +
              '</div>';
          }
        })();
      });
    }

    initBacklinks();
  }

  window.fw.pageActions.rating = { register: register };
})();
