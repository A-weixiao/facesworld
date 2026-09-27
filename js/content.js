// 标签页 / 折叠块 + 随机跳转工具
// 依赖：无（仅标准 DOM API）

// 标签页（.wiki-tabs）—— 纯 class 切换，不碰 URL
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

  // 折叠块（.collapsible-block）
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


// 随机跳转：fw.randomRedirect(tag, statusEl)
// tag      —— 页面 tags 里包含的标签，如 '区域'
// statusEl —— 状态提示元素（DOM 元素或 id 字符串）
// 逻辑：拉 /api/pages → 过滤含 tag 且不含管理/功能/总览 → 随机跳转
(function M6_5_random() {
  'use strict';

  window.fw.randomRedirect = function(requiredTag, statusEl) {
    if (!requiredTag) return;
    const el = (typeof statusEl === 'string')
      ? document.getElementById(statusEl)
      : statusEl;

    function setStatus(msg) {
      if (el) el.textContent = msg;
    }

    function pickAndRedirect(data) {
      const list = data.filter(function(p) {
        return Array.isArray(p.tags)
          && p.tags.indexOf(requiredTag) !== -1
          && p.tags.indexOf('管理') === -1
          && p.tags.indexOf('功能') === -1
          && p.tags.indexOf('总览') === -1;
      });
      if (!list.length) {
        setStatus('暂无可用' + requiredTag + '。');
        return;
      }
      const index = Math.floor(Math.random() * list.length);
      window.location.replace(list[index].path);
    }

    // 会话级缓存 60 秒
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

    fetch('/api/pages')
      .then(function(r) { return r.json(); })
      .then(function(resp) {
        const data = resp && Array.isArray(resp.pages) ? resp.pages : [];
        if (!Array.isArray(data)) throw new Error('索引格式错误');
        setCachedPages(data);
        pickAndRedirect(data);
      })
      .catch(function() {
        setStatus('⚠️ 索引加载失败。');
      });
  };
})();