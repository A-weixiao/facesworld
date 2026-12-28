// 内容交互
// 依赖：无
//
// 提供：
//   标签页（.wiki-tabs）的切换
//   折叠块（.collapsible-block）的展开与收起
//   fw.randomRedirect(tag, statusEl, options) 随机跳转
//   表格自动包裹（.table-wrap）
//   页面更新轮询（/api/page/version）
//
// 各功能均为独立 IIFE，互不依赖。

// ============================================================
// 标签页与折叠块
// ============================================================

(function M6_content() {
  'use strict';

  document.addEventListener('click', function (e) {
    const link = e.target.closest && e.target.closest('.wiki-tabs-nav a[data-tab]');
    if (!link) return;
    const group = link.closest('.wiki-tabs');
    if (!group) return;
    e.preventDefault();

    const targetKey = link.getAttribute('data-tab');
    group.querySelectorAll('.wiki-tabs-nav li').forEach(function (li) {
      li.classList.toggle('active', li.contains(link));
    });
    group.querySelectorAll('.wiki-tab-pane').forEach(function (pane) {
      pane.classList.toggle('active', pane.getAttribute('data-tab') === targetKey);
    });
  });

  // 折叠块不需要 JS 了。
  //
  // 原来这里有 24 行：查 .collapsible-block，找 folded / unfolded 两个
  // div 和它们的链接，绑 click 切换 display。现在结构改成原生
  // <details><summary>，展开收起由浏览器负责 —— 键盘可操作、屏幕阅读器
  // 会报状态、连 JS 都不用加载。
  //
  // 保留这段注释是为了让后来人知道"这里本来有代码，是故意删的不是漏了"。
})();

// ============================================================
// 全站版权声明自动注入
// ============================================================
// 依赖：/api/page
// 说明：每个页面都需要在底部显示「‡ 引用/授权」块。由于此逻辑是
//       全站必须的，放在 content.js 中而不是 page-actions.js 中，
//       以确保 404、搜索页等无工具栏页面也能正确显示。
//
// 署名格式：
//   “页面名”，作者：原作者、共同创作者1、共同创作者2，来自Face's World维基。
//   原文链接：<当前页地址>。遵循 CC BY-SA 4.0 协议。
// 作者取自 /api/page?path= 的 page 记录（author + coAuthors）；页面未收录
// 或接口失败时没有作者信息，退回不含“作者：”的兜底文案，标题仍从页面 DOM
// 读取，保证声明不会因为接口不可用而整体消失。

(function M6_8_licenseInjector() {
  'use strict';

  let root = null;
  let pagePath = '';
  let authorNames = [];
  let renderedSignature = null;
  let generation = 0;
  let retryTimers = [];

  function getPagePath() {
    let path = location.pathname;
    if (path === '/' || path === '') path = '/index.html';
    else if (!/\.html?$/i.test(path)) path += '.html';

    const host = location.hostname;
    let subSite = '';
    if (host.indexOf('sandbox.') === 0) subSite = 'sandbox';
    else if (host.indexOf('download.') === 0) subSite = 'download';
    else if (host.indexOf('admin.') === 0) subSite = 'admin';
    else if (host.indexOf('other.') === 0) subSite = 'other';
    if (subSite && !/^\/drafts\//.test(path) && !path.startsWith('/' + subSite + '/')) {
      path = '/' + subSite + path;
    }
    return path;
  }

  function buildAuthorNames(record) {
    const names = [];
    if (!record) return names;
    if (record.author) names.push(String(record.author));
    if (Array.isArray(record.coAuthors)) {
      record.coAuthors.forEach(function (ca) {
        const name = typeof ca === 'string' ? ca : ca && ca.name;
        if (name && names.indexOf(String(name)) === -1) names.push(String(name));
      });
    }
    return names;
  }

  function loadAuthors(requestGeneration) {
    return fetch('/api/page?path=' + encodeURIComponent(pagePath), { credentials: 'same-origin' })
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .then(function (resp) {
        if (requestGeneration !== generation) return;
        authorNames = buildAuthorNames(resp && resp.page);
        renderAndTrack(requestGeneration);
      })
      .catch(function () {
        // 接口失败：保留无作者的兜底声明，不阻塞页面其它功能。
      });
  }

  // 3. 渲染声明。
  //
  // 标题来源按可靠性排序，逐级回退：
  //   1) 页面上的标题元素（<h1> / .user-header-name）
  //   2) document.title（形如「区域 · Face's World维基」，去掉站点后缀）
  //   3) 路径推断（最后手段）
  //
  // 之所以要三级回退：部分页面由前端脚本注入标题，DOMContentLoaded 时
  // 标题元素可能还不存在；此时若直接退到路径推断，引用里就会显示
  // "regions.html" 这种文件名，而不是「区域」。
  //
  // 注意：原来这里还查 .page-title —— 那个类已经改成 <h1> 元素了，
  // 保留它只会是一段永不命中的死选择器。
  function readPageTitle() {
    const el = document.querySelector(
      '.page-container h1, .region-content h1, .user-header-name',
    );
    if (el) {
      const t = el.textContent.trim();
      if (t) return t;
    }

    // 退到 <title>：去掉「· 站点名」这类后缀
    const docTitle = (document.title || '').trim();
    if (docTitle) {
      const cut = docTitle.split(/\s*[·|—–-]\s*/)[0].trim();
      if (cut) return cut;
    }

    return pagePath.replace(/\.html?$/i, '').replace(/^\//, '');
  }

  function renderLicense() {
    const pageTitle = readPageTitle();

    const pageUrl = location.origin + pagePath.replace(/\.html?$/i, '.html');
    const authorPart = authorNames.length
      ? '作者：' + window.fw.esc(authorNames.join('、')) + '，'
      : '';

    root.innerHTML = `
      <div class="license-block">
        <details class="collapsible-block">
          <summary>‡ 引用/授权</summary>
          <div class="license-items">
            <div class="license-item">
              <div class="license-row">
                <span class="license-value">“${window.fw.esc(pageTitle)}”，${authorPart}来自Face's World维基。原文链接：<a class="license-link" href="${pageUrl}">${pageUrl}</a>。遵循 <a class="license-link" href="https://creativecommons.org/licenses/by-sa/4.0/deed.zh" target="_blank" rel="noopener">CC BY-SA 4.0</a> 协议。</span>
              </div>
            </div>
          </div>
        </details>
      </div>
    `;

    // 不再需要绑展开/收起：<details> 由浏览器处理。
    // 原来这里有 18 行手写显隐切换，现在整段消失。
  }

  // 渲染时机。
  //
  // 多数页面的标题是服务端渲染的，DOMContentLoaded 时已存在。
  // 但用户主页的 .user-header-name 由 user-page.js 异步注入，
  // 首次渲染时可能还没出现，于是退到了 <title> 或路径推断。
  //
  // 处理：先渲染一次，再在「authchange」事件与若干次短延迟后复检；
  // 若标题变了就重绘。复检次数有限，避免无谓的常驻定时器。
  function renderAndTrack(requestGeneration) {
    if (
      requestGeneration !== generation ||
      !root ||
      !root.isConnected ||
      /^\/drafts\//.test(pagePath)
    ) return;
    const title = readPageTitle();
    const signature = title + '\u0000' + authorNames.join('、');
    if (signature === renderedSignature) return;
    renderedSignature = signature;
    renderLicense();
  }

  function initializeLicense(initial) {
    generation++;
    const requestGeneration = generation;
    retryTimers.forEach(clearTimeout);
    retryTimers = [];
    root = document.getElementById('fw-license-root');
    pagePath = getPagePath();
    authorNames = [];
    renderedSignature = null;
    if (!root || /^\/drafts\//.test(pagePath)) return;
    renderAndTrack(requestGeneration);
    [120, 400, 1200, 2500].forEach(function (ms) {
      retryTimers.push(setTimeout(function () {
        renderAndTrack(requestGeneration);
      }, ms));
    });
    const authorsTask = loadAuthors(requestGeneration);
    if (initial && typeof window.fw.bootTask === 'function') window.fw.bootTask(authorsTask);
  }
  initializeLicense(true);
  window.addEventListener('fw:page-change', function () {
    initializeLicense(false);
  });

  // 异步内容到位后复检（用户主页 / 动态标题页面）
  window.addEventListener('authchange', function () {
    const requestGeneration = generation;
    setTimeout(function () {
      renderAndTrack(requestGeneration);
    }, 200);
  });

  // 作者信息不依赖标题是否已经就绪，独立请求一次。
  // 首屏闸门：等作者名返回并完成重绘后再显示页面，避免先出现无作者版本、
  // 随后再补上「作者：…」导致文字跳动。
  // The initial request is registered with the boot gate by initializeLicense.
})();

// 图片授权注入逻辑（独立出来）
(function injectImageLicenses() {
  let generation = 0;

  function initialize(initial) {
    const requestGeneration = ++generation;
    const contentArea = document.querySelector('.region-content');
    const root = document.getElementById('fw-license-root');
    if (!contentArea || !root) return;

    const imgs = contentArea.querySelectorAll('img[src^="/local--files/"]');
    if (!imgs.length) return;

    const fileNames = [];
    imgs.forEach((img) => {
      const src = img.getAttribute('src');
      const name = src.replace('/local--files/', '').split('?')[0];
      if (!fileNames.includes(name)) fileNames.push(name);
    });

    if (!fileNames.length) return;

    const metaTask = fetch('/api/page/local--files/meta?names=' + encodeURIComponent(fileNames.join(',')))
    .then((r) => r.json())
    .then((data) => {
      if (
        requestGeneration !== generation ||
        !root.isConnected ||
        !data ||
        !data.items ||
        !data.items.length
      ) return;

      // 素材卡片插到 .license-items 里（与"引用/授权"那段并列）。
      //
      // 原来查的是 .collapsible-block-content —— 那个类随折叠块改成
      // <details> 之后已经不存在了。用一个明确的容器类，比依赖结构更稳。
      const contentBox = root.querySelector('.license-items');
      if (!contentBox) return;

      let html = '';
      data.items.forEach((item) => {
        const license = item.license || '未知';

        // 图片的站内地址。即使协议是"原创"也要给出来，
        // 否则别人引用时无从定位原始文件。
        const fileUrl = location.origin + '/local--files/' + encodeURIComponent(item.name || '');

        // 如果是放弃版权的协议，只显示名称和协议
        if (license === 'CC0 公有领域' || license === '公有领域') {
          html += `
                  <div class="license-item">
                    <strong>图片名称：</strong>${window.fw.esc(item.name)}<br>
                    <strong>站内链接：</strong><a class="license-link" href="${fileUrl}">${fileUrl}</a><br>
                    <strong>授权协议：</strong>${window.fw.esc(license)}
                  </div>
                `;
          return; // 跳过后续
        }

        // 其他协议，正常拼装来源和作者
        let sourceHtml = item.source
          ? `<a class="license-link" href="${window.fw.escapeAttr(item.source)}" target="_blank" rel="noopener">${window.fw.esc(item.source)}</a>`
          : '无';

        // 原创图片：来源写"本站原创"，但站内链接照样给出来
        if (license === '原创') {
          sourceHtml = '本站原创';
        }

        const noteHtml = item.note ? `<br><strong>备注：</strong>${window.fw.esc(item.note)}` : '';

        html += `
                <div class="license-item">
                  <strong>图片名称：</strong>${window.fw.esc(item.name)}<br>
                  <strong>站内链接：</strong><a class="license-link" href="${fileUrl}">${fileUrl}</a><br>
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
    .catch((e) => console.warn('获取图片元数据失败', e));
    if (initial && typeof window.fw.bootTask === 'function') {
      window.fw.bootTask(metaTask);
    }
  }

  initialize(true);
  window.addEventListener('fw:page-change', function () {
    initialize(false);
  });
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
// 逻辑：拉取 /api/page，过滤含 tag 且不含 excludeTags 的页面，
// 从中随机跳转。候选列表在 sessionStorage 中缓存 60 秒。

(function M6_5_random() {
  'use strict';

  // 展示页在 e63e6ef 统一改成了 theme_<id>.html（下划线），而线上 D1 的
  // pages 记录是随 pages.json 一起迁移的，D1 里还留着旧的 theme-<id>.html。
  // 随机跳转直接拿 path 就会落到 404 的旧地址，所以这里把旧展示页路径
  // 规范化到当前真实文件。只动 theme 后的第一个连字符，ID 内部的连字符
  // 保持原样（faces-world 仍是 theme_faces-world.html）。
  //
  // 只适用于板式候选：其它页面即使碰巧叫 theme-* 也不猜。
  function resolveCandidatePath(pagePath, isThemeCandidate) {
    if (!isThemeCandidate || typeof pagePath !== 'string') return pagePath;
    return pagePath.replace(/^\/theme-([a-z0-9-]+)(\.html?)?$/i, '/theme_$1$2');
  }

  window.fw.randomRedirect = function (requiredTag, statusEl, options) {
    if (!requiredTag) return;
    options = options || {};
    const excludeTags = options.excludeTags || ['管理', '功能', '总览'];

    const el = typeof statusEl === 'string' ? document.getElementById(statusEl) : statusEl;

    function setStatus(msg) {
      if (el) el.textContent = msg;
    }

    function pickAndRedirect(data) {
      const list = data.filter(function (p) {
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
      const isThemeCandidate =
        requiredTag === '板式' && list[index].tags.indexOf('板式') !== -1;
      window.location.replace(resolveCandidatePath(list[index].path, isThemeCandidate));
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
        sessionStorage.setItem(
          CACHE_KEY,
          JSON.stringify({
            ts: Date.now(),
            data: data,
          }),
        );
      } catch (e) {}
    }

    const cached = getCachedPages();
    if (cached) {
      pickAndRedirect(cached);
      return;
    }

    window.fw
      .fetchWithFallback('/api/page', '/json/pages.json')
      .then(function (res) {
        if (!res.ok) throw new Error('索引加载失败');
        const data = res.isFallback
          ? res.data
          : res.data && Array.isArray(res.data.pages)
            ? res.data.pages
            : [];
        if (!Array.isArray(data)) throw new Error('索引格式错误');
        setCachedPages(data);
        pickAndRedirect(data);
      })
      .catch(function () {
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
  let observer = null;

  function wrapAll(root) {
    const scope = root || document;
    const tables = scope.querySelectorAll('table');
    for (let i = 0; i < tables.length; i++) {
      const t = tables[i];
      // 仅处理正文区与评论区中的表格
      if (!t.closest('.region-content') && !t.closest('.forum-content')) continue;
      // 已包裹过的跳过
      if (t.parentNode && t.parentNode.classList && t.parentNode.classList.contains('table-wrap'))
        continue;
      const w = document.createElement('div');
      w.className = 'table-wrap';
      t.parentNode.insertBefore(w, t);
      w.appendChild(t);
    }
  }

  function start() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    wrapAll();

    const root = document.querySelector('.region-content');
    if (!root || !window.MutationObserver) return;

    observer = new MutationObserver(function (muts) {
      for (let i = 0; i < muts.length; i++) {
        if (muts[i].addedNodes.length) {
          wrapAll(root);
          return;
        }
      }
    });
    observer.observe(root, { childList: true, subtree: true });
  }

  window.addEventListener('fw:page-change', start);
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
// 轮询 /api/page/version，页面 sha 变化时提示刷新。
//
// 轮询间隔 60 秒，最多 120 次（2 小时）。用户取消刷新后延迟 5 分钟
// 再检查。页面隐藏时暂停轮询。

(function M6_6_updateWatcher() {
  'use strict';

  let pagePath = '';

  const POLL_INTERVAL = 60 * 1000;
  const MAX_POLLS = 120;

  let initialSha = null;
  let polling = false;
  let polls = 0;
  let timer = null;
  let generation = 0;

  function fetchVersion(requestGeneration) {
    const requestPath = pagePath;
    return fetch('/api/page/version?path=' + encodeURIComponent(requestPath), {
      credentials: 'same-origin',
    })
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .then(function (data) {
        return requestGeneration === generation ? data : null;
      })
      .catch(function () {
        return null;
      });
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
      window.fw.ui
        .confirm(message, {
          title: '页面已更新',
          type: 'info',
          okLabel: '刷新',
          cancelLabel: '取消',
        })
        .then(function (ok) {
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
    const requestGeneration = generation;
    return fetchVersion(requestGeneration).then(function (data) {
      if (requestGeneration !== generation) return;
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
    if (polls > MAX_POLLS) {
      stop();
      return;
    }
    if (document.hidden) {
      timer = setTimeout(tick, POLL_INTERVAL);
      return;
    }
    checkOnce().then(function () {
      if (polling) timer = setTimeout(tick, POLL_INTERVAL);
    });
  }

  function start() {
    if (polling) return;
    pagePath = location.pathname;
    if (pagePath === '/' || pagePath === '') pagePath = '/index.html';
    else if (!/\.html?$/i.test(pagePath)) pagePath += '.html';
    polling = true;
    checkOnce().then(function () {
      if (polling) timer = setTimeout(tick, POLL_INTERVAL);
    });
  }

  // 页面从隐藏切换为可见时立即检查一次，不必等待下一次轮询
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && polling && initialSha !== null) {
      clearTimeout(timer);
      checkOnce().then(function () {
        if (polling) timer = setTimeout(tick, POLL_INTERVAL);
      });
    }
  });

  window.addEventListener('fw:page-change', function () {
    stop();
    generation++;
    initialSha = null;
    polls = 0;
    start();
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
  function initialize() {
    document.querySelectorAll('.region-content pre, .forum-content pre').forEach((pre) => {
      if (pre.parentNode.classList.contains('pre-wrap')) return;
      const wrap = document.createElement('div');
      wrap.className = 'pre-wrap';
      wrap.style.position = 'relative';
      pre.parentNode.insertBefore(wrap, pre);
      wrap.appendChild(pre);

      const btn = document.createElement('button');
      btn.className = 'pre-copy-btn';
      btn.textContent = '复制';
      btn.onclick = function () {
        window.fw.util
          .copyText(pre.innerText)
          .then(() => {
            btn.textContent = '已复制';
            setTimeout(() => (btn.textContent = '复制'), 1500);
          })
          .catch(() => {
            window.fw.ui.alert('复制失败，请手动选中', { type: 'error' });
          });
      };
      wrap.appendChild(btn);
    });
  }
  initialize();
  window.addEventListener('fw:page-change', initialize);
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

  function close() {
    modal.style.display = 'none';
  }

  document.addEventListener('click', function (e) {
    // data-no-lightbox：图片自己已经有查看器（例如沙盒站站内图片页的
    // .lf-lightbox）。没有这个豁免时，同一张图会被两套监听同时捕获，
    // 结果两盏灯箱一起打开、互相遮挡，关掉一盏还剩一盏。
    if (
      e.target.tagName === 'IMG' &&
      e.target.closest('.region-content') &&
      !e.target.closest('[data-no-lightbox]')
    ) {
      modal.querySelector('img').src = e.target.src;
      modal.style.display = 'flex';
    } else if (
      e.target === modal ||
      (e.target.tagName === 'IMG' && e.target.closest('.fw-lightbox'))
    ) {
      close();
    }
  });

  // Esc 关闭。
  //
  // 之前只有 click 监听，键盘用户打开灯箱后无法关闭（WCAG 2.1.2
  // No Keyboard Trap）。灯箱是全站的，所以这条对主站同样生效。
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && modal.style.display === 'flex') {
      close();
    }
  });
})();
