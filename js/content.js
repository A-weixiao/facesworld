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
// 全站版权声明自动注入
// ============================================================
// 依赖：/api/pages
// 说明：每个页面都需要在底部显示「‡ 引用/授权」块。由于此逻辑是
//       全站必须的，放在 content.js 中而不是 page-actions.js 中，
//       以确保 404、搜索页等无工具栏页面也能正确显示。

(function M6_8_licenseInjector() {
  'use strict';

  // 1. 查找容器。如果页面没有这个容器，或者路径是草稿、特殊页面，直接退出。
  const root = document.getElementById('fw-license-root');
  if (!root) return;

  let pagePath = location.pathname;
  if (pagePath === '/' || pagePath === '') {
    pagePath = '/index.html';
  } else if (!/\.html?$/i.test(pagePath)) {
    pagePath = pagePath + '.html';
  }

  // 沙盒域名映射（与 page-actions.js 的逻辑保持一致）
  const isSandboxHost = location.hostname.indexOf('sandbox.') === 0;
  const isSandboxPrefixed = /^\/sandbox\//.test(pagePath);
  if (isSandboxHost && !/^\/drafts\//.test(pagePath) && !isSandboxPrefixed) {
    pagePath = '/sandbox' + pagePath;
  }

  // 草稿（drafts/）不需要这层引用声明，或者可以根据需要修改
  if (/^\/drafts\//.test(pagePath)) return;

  // 2. 独立请求页面元数据（因为不依赖 page-actions 的 context）
  fetch('/api/pages?path=' + encodeURIComponent(pagePath))
    .then(r => r.json())
    .then(resp => {
      const record = resp && resp.page;
      if (!record) return; // 如果页面没被收录，不显示引用

      // 3. 构建作者名单（用顿号连接）
      const authors = [];
      if (record.author) authors.push(record.author);
      if (Array.isArray(record.coAuthors)) {
        record.coAuthors.forEach(ca => {
          const name = typeof ca === 'string' ? ca : (ca && ca.name);
          if (name && !authors.includes(name)) authors.push(name);
        });
      }
      
      if (authors.length === 0) return;
      const authorStr = authors.join('、');

      // 4. 生成完整 URL
      const pageUrl = location.origin + pagePath.replace(/\.html?$/i, '.html');
      const pageTitle = record.title || pagePath.replace(/\.html?$/i, '');

      // 5. 渲染主授权块
      root.innerHTML = `
        <div class="license-block">
          <div class="collapsible-block">
            <div class="collapsible-block-folded">
              <a class="collapsible-block-link" href="javascript:;">‡ 引用/授权</a>
            </div>
            <div class="collapsible-block-unfolded" style="display:none;">
              <div class="collapsible-block-unfolded-link">
                <a class="collapsible-block-link" href="javascript:;">‡ 收起</a>
              </div>
              <div class="collapsible-block-content">
                <div class="license-item">
                  <div class="license-row">
                    <span class="license-value">“${window.fw.esc(pageTitle)}”，作者 ${window.fw.esc(authorStr)}，来自Face's World维基。原文链接：<a href="${pageUrl}">${pageUrl}</a>。遵循 <a href="https://creativecommons.org/licenses/by-sa/4.0/deed.zh" target="_blank" rel="noopener">CC BY-SA 4.0</a> 协议。</span>
                  </div>
                </div>
                <!-- 图片授权卡片将自动追加到此处 -->
              </div>
            </div>
          </div>
        </div>
      `;

      // 6. 触发折叠块的 JS 绑定（因为这里动态注入了 HTML，需要重新绑定）
      // 为了不依赖 content.js 原有的初始化时机，简单绑定一下
      const block = root.querySelector('.collapsible-block');
      if (block) {
        const foldedLink = block.querySelector('.collapsible-block-folded a');
        const unfoldedLink = block.querySelector('.collapsible-block-unfolded-link a');
        const foldedDiv = block.querySelector('.collapsible-block-folded');
        const unfoldedDiv = block.querySelector('.collapsible-block-unfolded');
        
        foldedLink.addEventListener('click', function(e) {
          e.preventDefault();
          foldedDiv.style.display = 'none';
          unfoldedDiv.style.display = 'block';
        });
        unfoldedLink.addEventListener('click', function(e) {
          e.preventDefault();
          unfoldedDiv.style.display = 'none';
          foldedDiv.style.display = 'block';
        });
      }

      // 7. 扫描并注入图片授权
      injectImageLicenses(root);
    })
    .catch(e => {
      console.warn('加载版权信息失败，启用兜底声明', e);
      const pageUrl = location.origin + pagePath.replace(/\.html?$/i, '.html');
      const pageTitle = pagePath.replace(/\.html?$/i, '');
      root.innerHTML = `
        <div class="license-block">
          <div class="collapsible-block">
            <div class="collapsible-block-folded">
              <a class="collapsible-block-link" href="javascript:;">‡ 引用/授权</a>
            </div>
            <div class="collapsible-block-unfolded" style="display:none;">
              <div class="collapsible-block-content">
                <div class="license-item">
                  <div class="license-row">
                    <span class="license-value">“${window.fw.esc(pageTitle)}”，来自Face's World维基。原文链接：<a href="${pageUrl}">${pageUrl}</a>。遵循 <a href="https://creativecommons.org/licenses/by-sa/4.0/deed.zh" target="_blank">CC BY-SA 4.0</a> 协议。</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;
      // 绑定折叠逻辑
      const block = root.querySelector('.collapsible-block');
      if (block) {
        const foldedLink = block.querySelector('.collapsible-block-folded a');
        const unfoldedLink = block.querySelector('.collapsible-block-unfolded-link a');
        const foldedDiv = block.querySelector('.collapsible-block-folded');
        const unfoldedDiv = block.querySelector('.collapsible-block-unfolded');
        if (foldedLink) foldedLink.addEventListener('click', function(e) { e.preventDefault(); foldedDiv.style.display = 'none'; unfoldedDiv.style.display = 'block'; });
        if (unfoldedLink) unfoldedLink.addEventListener('click', function(e) { e.preventDefault(); unfoldedDiv.style.display = 'none'; foldedDiv.style.display = 'block'; });
      }
    });

  // 图片授权注入逻辑（独立出来）
      (function injectImageLicenses() {
        const contentArea = document.querySelector('.region-content');
        const root = document.getElementById('fw-license-root');
        if (!contentArea || !root) return;

        // 扫描正文里的图片
        const imgs = contentArea.querySelectorAll('img[src^="/local--files/"]');
        if (!imgs.length) return;

        const fileNames = [];
        imgs.forEach(img => {
          const src = img.getAttribute('src');
          const name = src.replace('/local--files/', '').split('?')[0];
          // 这里直接用带有后缀的完整文件名去匹配
          if (!fileNames.includes(name)) fileNames.push(name);
        });

        if (!fileNames.length) return;

        fetch('/api/local--files/meta?names=' + encodeURIComponent(fileNames.join(',')))
          .then(r => r.json())
          .then(data => {
            if (!data || !data.items || !data.items.length) return;
            
            const contentBox = root.querySelector('.collapsible-block-content');
            if (!contentBox) return;

            let html = '';
            data.items.forEach(item => {
              const license = item.license || '未知';
              
              // 如果是放弃版权的协议，只显示名称和协议
              if (license === 'CC0 公有领域' || license === '公有领域') {
                html += `
                  <div class="license-item">
                    <strong>图片名称：</strong>${window.fw.esc(item.name)}<br>
                    <strong>授权协议：</strong>${window.fw.esc(license)}
                  </div>
                `;
                return; // 跳过后续
              }

              // 其他协议，正常拼装来源和作者
              let sourceHtml = item.source 
                ? `<a href="${window.fw.escapeAttr(item.source)}" target="_blank" rel="noopener">${window.fw.esc(item.source)}</a>` 
                : '无';
              
              let noteHtml = item.note ? `<br><strong>备注：</strong>${window.fw.esc(item.note)}` : '';
              
              // 如果是原创，没必要把长长的站内相对路径显示出来，可以直接写“本站原创”
              if (license === '原创') {
                 sourceHtml = '本站原创';
              }

              html += `
                <div class="license-item">
                  <strong>图片名称：</strong>${window.fw.esc(item.name)}<br>
                  <strong>来源链接：</strong>${sourceHtml}<br>
                  <strong>作者：</strong>${window.fw.esc(item.author || '未知')}<br>
                  <strong>授权协议：</strong>${window.fw.esc(license)}${noteHtml}
                </div>
              `;
            });

            if (html) {
              contentBox.insertAdjacentHTML('beforeend', html);
            }
          })
          .catch(e => console.warn('获取图片元数据失败', e));
      })();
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

// ============================================================
// 代码块自动加“复制”按钮
// ============================================================
(function M6_9_codeCopy() {
  'use strict';
  document.querySelectorAll('.region-content pre, .forum-content pre').forEach(pre => {
    if (pre.parentNode.classList.contains('pre-wrap')) return; // 防重复
    const wrap = document.createElement('div');
    wrap.className = 'pre-wrap';
    wrap.style.position = 'relative';
    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(pre);

    const btn = document.createElement('button');
    btn.className = 'pre-copy-btn';
    btn.textContent = '复制';
    btn.onclick = function() {
      window.fw.util.copyText(pre.innerText).then(() => {
        btn.textContent = '已复制';
        setTimeout(() => btn.textContent = '复制', 1500);
      }).catch(() => {
        window.fw.ui.alert('复制失败，请手动选中', {type: 'error'});
      });
    };
    wrap.appendChild(btn);
  });
})();

// ============================================================
// 图片点击全屏查看
// ============================================================
(function M6_10_imageLightbox() {
  'use strict';
  const modal = document.createElement('div');
  modal.className = 'fw-lightbox';
  modal.innerHTML = '<img src="" alt="">';
  modal.style.display = 'none';
  document.body.appendChild(modal);

  document.addEventListener('click', function(e) {
    if (e.target.tagName === 'IMG' && e.target.closest('.region-content')) {
      modal.querySelector('img').src = e.target.src;
      modal.style.display = 'flex';
    } else if (e.target === modal || e.target.tagName === 'IMG' && e.target.closest('.fw-lightbox')) {
      modal.style.display = 'none';
    }
  });
})();