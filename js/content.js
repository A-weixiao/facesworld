// 内容交互
// 依赖：无
//
// 提供：
//   标签页（.wiki-tabs）的切换
//   折叠块（.collapsible-block）的展开与收起
//   fw.randomRedirect(tag, statusEl, options) 随机跳转
//   表格自动包裹（.table-wrap）
//   页面更新轮询（/api/page-version）
//
// 各功能均为独立 IIFE，互不依赖。

// ============================================================
// 标签页与折叠块
// ============================================================

(function M6_content() {
  'use strict';

  const tabGroups = document.querySelectorAll('.wiki-tabs');
  if (tabGroups.length) {
    tabGroups.forEach(function(group) {
      const links = group.querySelectorAll('.wiki-tabs-nav a');
      const panes = group.querySelectorAll('.wiki-tab-pane');

      if (!links.length) return;

      links.forEach(function(link) {
        link.addEventListener('click', function(e) {
          e.preventDefault();
          const targetKey = this.getAttribute('data-tab');
          if (!targetKey) return;

          group.querySelectorAll('.wiki-tabs-nav li').forEach(function(li) {
            li.classList.remove('active');
          });
          this.parentNode.classList.add('active');

          panes.forEach(function(pane) {
            if (pane.getAttribute('data-tab') === targetKey) {
              pane.classList.add('active');
            } else {
              pane.classList.remove('active');
            }
          });
        });
      });
    });
  }

  // 折叠块
  const blocks = document.querySelectorAll('.collapsible-block');
  if (blocks.length) {
    blocks.forEach(function(block) {
      const foldedLink   = block.querySelector('.collapsible-block-folded a');
      const unfoldedLink = block.querySelector('.collapsible-block-unfolded-link a');
      const foldedDiv    = block.querySelector('.collapsible-block-folded');
      const unfoldedDiv  = block.querySelector('.collapsible-block-unfolded');

      if (foldedLink && unfoldedDiv && foldedDiv) {
        foldedLink.addEventListener('click', function(e) {
          e.preventDefault();
          foldedDiv.style.display = 'none';
          unfoldedDiv.style.display = 'block';
        });
      }
      if (unfoldedLink && foldedDiv && unfoldedDiv) {
        unfoldedLink.addEventListener('click', function(e) {
          e.preventDefault();
          unfoldedDiv.style.display = 'none';
          foldedDiv.style.display = 'block';
        });
      }
    });
  }
})();

// ============================================================
// 随机跳转
// ============================================================
//
// 用法：fw.randomRedirect(tag, statusEl, options)
//   tag      页面 tags 需包含的标签，如 '区域'
//   statusEl 状态提示元素（DOM 元素或 id 字符串）
//   options.excludeTags  排除的标签，默认 ['管理', '功能', '总览']
//
// 逻辑：拉取 /api/pages，过滤含 tag 且不含 excludeTags 的页面，
// 从中随机跳转。候选列表在 sessionStorage 中缓存 60 秒。

(function M6_5_random() {
  'use strict';

  window.fw.randomRedirect = function(requiredTag, statusEl, options) {
    if (!requiredTag) return;
    options = options || {};
    const excludeTags = options.excludeTags || ['管理', '功能', '总览'];

    const el = (typeof statusEl === 'string')
      ? document.getElementById(statusEl)
      : statusEl;

    function setStatus(msg) {
      if (el) el.textContent = msg;
    }

    function pickAndRedirect(data) {
      const list = data.filter(function(p) {
        if (!Array.isArray(p.tags)) return false;
        if (p.tags.indexOf(requiredTag) === -1) return false;
        for (let i = 0; i < excludeTags.length; i++) {
          if (p.tags.indexOf(excludeTags[i]) !== -1) return false;
        }
        return true;
      });
      if (!list.length) {
        setStatus('暂无可用' + requiredTag + '。');
        return;
      }
      const index = Math.floor(Math.random() * list.length);
      window.location.replace(list[index].path);
    }

    const CACHE_KEY = 'fw:pages:random:cache';
    const CACHE_TTL = 60 * 1000;

    function getCachedPages() {
      try {
        const raw = sessionStorage.getItem(CACHE_KEY);
        if (!raw) return null;
        const obj = JSON.parse(raw);
        if (!obj || !obj.ts || !Array.isArray(obj.data)) return null;
        if (Date.now() - obj.ts > CACHE_TTL) return null;
        return obj.data;
      } catch (e) {
        return null;
      }
    }

    function setCachedPages(data) {
      try {
        sessionStorage.setItem(CACHE_KEY, JSON.stringify({
          ts: Date.now(),
          data: data
        }));
      } catch (e) {}
    }

    const cached = getCachedPages();
    if (cached) {
      pickAndRedirect(cached);
      return;
    }

    window.fw.fetchWithFallback('/api/pages', '/json/pages.json')
      .then(function(res) {
        if (!res.ok) throw new Error('索引加载失败');
        const data = res.isFallback ? res.data : (res.data && Array.isArray(res.data.pages) ? res.data.pages : []);
        if (!Array.isArray(data)) throw new Error('索引格式错误');
        setCachedPages(data);
        pickAndRedirect(data);
      })
      .catch(function() {
        setStatus('索引加载失败。');
      });
  };
})();

// ============================================================
// 表格自动包裹
// ============================================================
//
// 为正文区与评论区的 <table> 套一层 .table-wrap，使内容过宽的表格
// 可横向滚动，不撑破页面。
//
// 动态添加的表格（评论渲染、Markdown 生成等）由 MutationObserver
// 监听，无需手动调用。

(function M6_7_tableWrap() {
  'use strict';

  function wrapAll(root) {
    const scope = root || document;
    const tables = scope.querySelectorAll('table');
    for (let i = 0; i < tables.length; i++) {
      const t = tables[i];
      // 仅处理正文区与评论区中的表格
      if (!t.closest('.region-content') && !t.closest('.forum-content')) continue;
      // 已包裹过的跳过
      if (t.parentNode && t.parentNode.classList &&
          t.parentNode.classList.contains('table-wrap')) continue;
      const w = document.createElement('div');
      w.className = 'table-wrap';
      t.parentNode.insertBefore(w, t);
      w.appendChild(t);
    }
  }

  function start() {
    wrapAll();

    const root = document.querySelector('.region-content');
    if (!root || !window.MutationObserver) return;

    const mo = new MutationObserver(function(muts) {
      for (let i = 0; i < muts.length; i++) {
        if (muts[i].addedNodes.length) { wrapAll(root); return; }
      }
    });
    mo.observe(root, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();

// ============================================================
// 页面更新检测
// ============================================================
//
// 轮询 /api/page-version，页面 sha 变化时提示刷新。
//
// 轮询间隔 60 秒，最多 120 次（2 小时）。用户取消刷新后延迟 5 分钟
// 再检查。页面隐藏时暂停轮询。
//
// 工具页与几乎不变的页面不轮询，见 SKIP 表。

(function M6_6_updateWatcher() {
  'use strict';

  let pagePath = location.pathname;
  if (pagePath === '/' || pagePath === '') {
    pagePath = '/index.html';
  } else if (!/\.html?$/i.test(pagePath)) {
    return;
  }

  const SKIP = {
    '/sandbox': 1,
    '/review': 1,
    '/search': 1,
    '/forum': 1,
    '/users': 1,
    '/themes': 1,
    '/local--files': 1,
    '/timeline': 1,
    '/random-region': 1,
    '/random-entity': 1,
    '/random-object': 1,
    '/random-event': 1,
    '/terms': 1,
    '/privacy': 1
  };
  if (SKIP[pagePath]) return;

  const POLL_INTERVAL = 60 * 1000;
  const MAX_POLLS = 120;

  let initialSha = null;
  let polling = false;
  let polls = 0;
  let timer = null;

  function fetchVersion() {
    return fetch('/api/page-version?path=' + encodeURIComponent(pagePath), {
      credentials: 'same-origin'
    })
    .then(function(r) { return r.ok ? r.json() : null; })
    .catch(function() { return null; });
  }

  function stop() {
    polling = false;
    clearTimeout(timer);
    timer = null;
  }

  function showDialog() {
    stop();

    const message = '这个页面刚刚更新了。\n\n刷新页面观看更新的内容。';

    if (window.fw && window.fw.ui && window.fw.ui.confirm) {
      window.fw.ui.confirm(message, {
        title: '页面已更新',
        type: 'info',
        okLabel: '刷新',
        cancelLabel: '取消'
      }).then(function(ok) {
        if (ok) {
          location.reload();
        } else if (polls < MAX_POLLS) {
          polling = true;
          timer = setTimeout(tick, 5 * 60 * 1000);
        }
      });
    } else {
      if (window.confirm(message)) location.reload();
    }
  }

  function checkOnce() {
    return fetchVersion().then(function(data) {
      if (!data || typeof data.sha !== 'string') return;
      if (initialSha === null) {
        initialSha = data.sha;
        return;
      }
      if (data.sha !== initialSha) {
        showDialog();
      }
    });
  }

  function tick() {
    if (!polling) return;
    polls++;
    if (polls > MAX_POLLS) { stop(); return; }
    if (document.hidden) {
      timer = setTimeout(tick, POLL_INTERVAL);
      return;
    }
    checkOnce().then(function() {
      if (polling) timer = setTimeout(tick, POLL_INTERVAL);
    });
  }

  function start() {
    if (polling) return;
    polling = true;
    checkOnce().then(function() {
      if (polling) timer = setTimeout(tick, POLL_INTERVAL);
    });
  }

  // 页面从隐藏切换为可见时立即检查一次，不必等待下一次轮询
  document.addEventListener('visibilitychange', function() {
    if (!document.hidden && polling && initialSha !== null) {
      clearTimeout(timer);
      checkOnce().then(function() {
        if (polling) timer = setTimeout(tick, POLL_INTERVAL);
      });
    }
  });

  if (window.fw && window.fw.rolesReady) {
    window.fw.rolesReady.then(start).catch(start);
  } else {
    start();
  }
})();