// Same-document navigation for pages on the main site origin.
//
// The shared shell is kept in place. Only the page-specific children, metadata,
// styles, and scripts are refreshed; route scripts receive an abortable lifecycle.
(function M11_navigation() {
  'use strict';

  const fw = window.fw || (window.fw = {});
  const originalDocumentAdd = document.addEventListener;
  const originalWindowAdd = window.addEventListener;
  const originalDocumentRemove = document.removeEventListener;
  const originalWindowRemove = window.removeEventListener;
  const scriptVersion = (function () {
    const src = document.currentScript && document.currentScript.src;
    return src ? new URL(src).search : '';
  })();

  let presets = {};
  let activeController = null;
  let collectingRouteListeners = false;
  let initialRoute = true;
  let requestController = null;
  let navigationId = 0;
  let isCommitting = false;
  let scrollTimer = null;
  if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
  window.history.replaceState(
    Object.assign({}, window.history.state || {}, { fwScrollY: window.scrollY }),
    '',
  );

  function withRouteSignal(options) {
    if (!collectingRouteListeners || !activeController) return options;
    if (typeof options === 'boolean') {
      return { capture: options, signal: activeController.signal };
    }
    return Object.assign({}, options || {}, { signal: activeController.signal });
  }

  document.addEventListener = function (type, listener, options) {
    if (
      collectingRouteListeners &&
      !initialRoute &&
      (type === 'DOMContentLoaded' || type === 'load') &&
      document.readyState !== 'loading'
    ) {
      Promise.resolve().then(function () {
        if (activeController && !activeController.signal.aborted) {
          const event = new Event(type);
          Object.defineProperty(event, 'target', { value: document });
          if (typeof listener === 'function') listener.call(document, event);
          else if (listener && typeof listener.handleEvent === 'function') listener.handleEvent(event);
        }
      });
      return;
    }
    return originalDocumentAdd.call(this, type, listener, withRouteSignal(options));
  };

  window.addEventListener = function (type, listener, options) {
    if (
      collectingRouteListeners &&
      !initialRoute &&
      type === 'load' &&
      document.readyState === 'complete'
    ) {
      Promise.resolve().then(function () {
        if (activeController && !activeController.signal.aborted) {
          const event = new Event(type);
          if (typeof listener === 'function') listener.call(window, event);
          else if (listener && typeof listener.handleEvent === 'function') listener.handleEvent(event);
        }
      });
      return;
    }
    return originalWindowAdd.call(this, type, listener, withRouteSignal(options));
  };

  document.removeEventListener = function (type, listener, options) {
    return originalDocumentRemove.call(this, type, listener, options);
  };
  window.removeEventListener = function (type, listener, options) {
    return originalWindowRemove.call(this, type, listener, options);
  };

  function startRouteLifecycle(isInitial) {
    if (activeController) {
      if (!initialRoute) window.dispatchEvent(new CustomEvent('fw:page-leave'));
      activeController.abort();
    }
    activeController = new AbortController();
    initialRoute = !!isInitial;
    collectingRouteListeners = true;
  }

  function finishRouteLifecycle() {
    collectingRouteListeners = false;
    initialRoute = false;
  }

  function endInitialRoute() {
    window.setTimeout(finishRouteLifecycle, 0);
  }

  function addVersion(src) {
    if (!scriptVersion) return src;
    const url = new URL(src, location.href);
    const params = new URLSearchParams(scriptVersion);
    params.forEach(function (value, key) {
      url.searchParams.set(key, value);
    });
    return url.pathname + url.search + url.hash;
  }

  function loadScript(src, routeToken, type) {
    return new Promise(function (resolve, reject) {
      const script = document.createElement('script');
      script.src = addVersion(src);
      script.async = false;
      if (type === 'module') script.type = 'module';
      script.dataset.fwRouteScript = String(routeToken);
      script.onload = function () {
        script.remove();
        resolve();
      };
      script.onerror = function () {
        script.remove();
        reject(new Error('Failed to load route script: ' + src));
      };
      document.body.appendChild(script);
    });
  }

  function runInlineScript(source, routeToken) {
    const type = (source.type || '').trim().toLowerCase();
    const script = document.createElement('script');
    script.dataset.fwRouteScript = String(routeToken);
    if (type) script.type = type;
    if (source.nonce) script.nonce = source.nonce;
    script.textContent =
      type === 'module'
        ? source.textContent
        : '(function () {\n' + source.textContent + '\n}).call(window);';

    if (type === 'module') {
      return new Promise(function (resolve, reject) {
        script.onload = function () {
          script.remove();
          resolve();
        };
        script.onerror = function () {
          script.remove();
          reject(new Error('Failed to execute an inline module script'));
        };
        document.body.appendChild(script);
      });
    }

    document.body.appendChild(script);
    script.remove();
    return Promise.resolve();
  }

  function executePageScript(source, routeToken) {
    const type = (source.type || '').trim().toLowerCase();
    if (type && type !== 'text/javascript' && type !== 'application/javascript' && type !== 'module') {
      return Promise.resolve();
    }
    if (source.getAttribute('src')) {
      return loadScript(source.getAttribute('src'), routeToken, type);
    }
    return runInlineScript(source, routeToken);
  }

  function getPagePreset(doc) {
    const boot = doc.querySelector('script[src*="/js/boot.js"][data-preset]');
    return boot ? boot.getAttribute('data-preset') : null;
  }

  function getBootScript(doc) {
    return doc.querySelector('script[src*="/js/boot.js"]');
  }

  function bodyScripts(doc) {
    return Array.prototype.slice.call(doc.body.querySelectorAll('script'));
  }

  function isBootScript(script) {
    const src = script.getAttribute('src');
    return !!(src && new URL(src, location.href).pathname === '/js/boot.js');
  }

  function copyMetadata(doc, baseUrl) {
    document.title = doc.title;
    document.head.querySelectorAll('[data-fw-route-meta]').forEach(function (node) {
      node.remove();
    });
    document.head
      .querySelectorAll('meta[name="description"], meta[name="robots"], meta[name="theme-color"], meta[property^="og:"], link[rel="canonical"]')
      .forEach(function (node) {
        node.remove();
      });

    doc.head.querySelectorAll('meta[name], meta[property], link[rel="canonical"]').forEach(function (node) {
      if (node.tagName === 'META' && node.name.toLowerCase() === 'viewport') return;
      if (node.tagName === 'META') {
        const key = node.name.toLowerCase() || (node.getAttribute('property') || '').toLowerCase();
        if (key !== 'description' && key !== 'robots' && key !== 'theme-color' && key.indexOf('og:') !== 0) {
          return;
        }
      }
      const clone = document.importNode(node, true);
      if (clone.tagName === 'LINK') clone.href = new URL(node.getAttribute('href'), baseUrl).href;
      clone.dataset.fwRouteMeta = 'true';
      document.head.appendChild(clone);
    });

    document.head.querySelectorAll('[data-fw-route-style]').forEach(function (node) {
      node.remove();
    });
    doc.head.querySelectorAll('style, link[rel="stylesheet"]').forEach(function (node) {
      if (
        node.tagName === 'LINK' &&
        new URL(node.getAttribute('href'), baseUrl).pathname === '/css/common.css'
      ) return;
      const clone = document.importNode(node, true);
      if (clone.tagName === 'LINK') clone.href = new URL(node.getAttribute('href'), baseUrl).href;
      clone.dataset.fwRouteStyle = 'true';
      document.head.appendChild(clone);
    });
  }

  function replaceWrapperContents(doc) {
    const currentWrapper = document.querySelector('.wiki-wrapper');
    const nextWrapper = doc.querySelector('.wiki-wrapper');
    const currentHeader = currentWrapper && currentWrapper.querySelector(':scope > .site-header');
    const currentFooter = currentWrapper && currentWrapper.querySelector(':scope > .site-footer');
    const nextHeader = nextWrapper && nextWrapper.querySelector(':scope > .site-header');
    const nextFooter = nextWrapper && nextWrapper.querySelector(':scope > .site-footer');
    if (!currentWrapper || !nextWrapper || !currentHeader || !currentFooter || !nextHeader || !nextFooter) {
      throw new Error('Page does not use the shared main-site shell');
    }

    const nodes = Array.prototype.slice.call(nextWrapper.childNodes).map(function (node) {
      if (node === nextHeader) return currentHeader;
      if (node === nextFooter) return currentFooter;
      return document.importNode(node, true);
    });
    currentWrapper.replaceChildren.apply(currentWrapper, nodes);
    if (doc.body.classList.contains('auth-page')) document.body.classList.add('auth-page');
    else document.body.classList.remove('auth-page');
  }

  function emitPageChange(url, preset, isPopstate) {
    window.dispatchEvent(
      new CustomEvent('fw:page-change', {
        detail: { url: url.href, preset: preset, isPopstate: !!isPopstate },
      }),
    );
  }

  function executeRouteScripts(doc, preset, token) {
    const scripts = bodyScripts(doc);
    const boot = getBootScript(doc);
    const bootIndex = boot ? scripts.indexOf(boot) : -1;
    const beforeBoot = bootIndex < 0 ? [] : scripts.slice(0, bootIndex);
    const afterBoot = bootIndex < 0 ? scripts : scripts.slice(bootIndex + 1);
    const modules = presets[preset];

    if (!Array.isArray(modules)) throw new Error('Unsupported page preset: ' + preset);

    return beforeBoot
      .reduce(function (chain, script) {
        return chain.then(function () {
          return executePageScript(script, token);
        });
      }, Promise.resolve())
      .then(function () {
        return modules.reduce(function (chain, src) {
          return chain.then(function () {
            return loadScript(src, token);
          });
        }, Promise.resolve());
      })
      .then(function () {
        return afterBoot.reduce(function (chain, script) {
          return chain.then(function () {
            if (isBootScript(script)) return;
            return executePageScript(script, token);
          });
        }, Promise.resolve());
      });
  }

  function updateHistory(url, mode) {
    if (mode === 'push') {
      window.history.replaceState(
        Object.assign({}, window.history.state || {}, { fwScrollY: window.scrollY }),
        '',
      );
      window.history.pushState({ fwScrollY: 0 }, '', url.href);
    } else if (mode === 'replace') {
      window.history.replaceState({ fwScrollY: window.scrollY }, '', url.href);
    }
  }

  function restoreScroll(url, mode) {
    if (mode === 'pop') {
      const y = window.history.state && Number(window.history.state.fwScrollY);
      window.scrollTo(0, Number.isFinite(y) ? y : 0);
    } else if (url.hash) {
      let id = url.hash.slice(1);
      try {
        id = decodeURIComponent(id);
      } catch (error) {
        id = '';
      }
      const target = id ? document.getElementById(id) : null;
      // 首页等 SPA 用 hash 选择视图（#world），页面上没有同名元素：
      // 视图由页面脚本按 location.hash 恢复，这里只负责回到顶部。
      if (target) target.scrollIntoView();
      else window.scrollTo(0, 0);
    } else {
      window.scrollTo(0, 0);
    }
  }

  function getPageLoadingKind(url) {
    if (url.pathname === '/login.html') return 'account';
    if (/^\/users\/[^/]+/.test(url.pathname)) return 'profile';
    if (/^\/admin(?:\/|$)/.test(url.pathname)) return 'dashboard';
    if (url.pathname === '/' || url.pathname === '/index.html') return 'list';

    const pageName = url.pathname.replace(/\/+$/, '').split('/').pop().replace(/\.html?$/i, '');
    if (
      /^(?:themes|regions|objects|entities|legends|timeline|search|documents|forum|download|home|old_hub|trimmed_hub)$/.test(
        pageName,
      )
    ) {
      return 'list';
    }
    return 'article';
  }

  function skeletonLine(size) {
    return '<span class="fw-skeleton fw-skeleton-line fw-skeleton-line--' + size + '"></span>';
  }

  function getPageLoadingSkeleton(kind) {
    if (kind === 'account') {
      return (
        '<div class="fw-loading-account">' +
          '<div class="fw-loading-account-heading">' +
            skeletonLine('title') + skeletonLine('short') +
          '</div>' +
          '<div class="fw-loading-account-grid">' +
            '<div class="fw-loading-account-intro fw-skeleton">' +
              skeletonLine('short') + skeletonLine('heading') + skeletonLine('heading') +
              skeletonLine('wide') + skeletonLine('wide') +
            '</div>' +
            '<div class="fw-loading-account-form fw-skeleton">' +
              skeletonLine('heading') + skeletonLine('wide') + skeletonLine('wide') +
              skeletonLine('wide') + skeletonLine('button') +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }

    if (kind === 'profile') {
      return (
        '<div class="fw-loading-profile">' +
          '<div class="fw-loading-profile-header fw-skeleton">' +
            '<span class="fw-skeleton fw-loading-avatar"></span>' +
            '<div class="fw-loading-profile-info">' +
              skeletonLine('heading') + skeletonLine('short') + skeletonLine('medium') +
            '</div>' +
          '</div>' +
          '<div class="fw-loading-tabs">' +
            '<span class="fw-skeleton fw-loading-tab"></span>' +
            '<span class="fw-skeleton fw-loading-tab"></span>' +
            '<span class="fw-skeleton fw-loading-tab"></span>' +
          '</div>' +
          '<div class="fw-loading-profile-body fw-skeleton">' +
            skeletonLine('medium') + skeletonLine('wide') + skeletonLine('wide') +
            skeletonLine('medium') +
          '</div>' +
        '</div>'
      );
    }

    if (kind === 'dashboard') {
      return (
        '<div class="fw-loading-dashboard">' +
          skeletonLine('title') +
          '<div class="fw-loading-stats">' +
            '<span class="fw-skeleton fw-loading-stat"></span>' +
            '<span class="fw-skeleton fw-loading-stat"></span>' +
            '<span class="fw-skeleton fw-loading-stat"></span>' +
          '</div>' +
          '<div class="fw-loading-rows">' +
            Array.from({ length: 5 }, function () {
              return '<span class="fw-skeleton fw-loading-row"></span>';
            }).join('') +
          '</div>' +
        '</div>'
      );
    }

    if (kind === 'list') {
      return (
        '<div class="fw-loading-list">' +
          skeletonLine('title') + skeletonLine('medium') +
          '<div class="fw-loading-cards">' +
            Array.from({ length: 6 }, function () {
              return (
                '<div class="fw-loading-card fw-skeleton">' +
                  '<span class="fw-skeleton fw-loading-card-image"></span>' +
                  '<span class="fw-loading-card-copy">' +
                    skeletonLine('medium') + skeletonLine('short') +
                  '</span>' +
                '</div>'
              );
            }).join('') +
          '</div>' +
        '</div>'
      );
    }

    return (
      '<div class="fw-loading-article">' +
        skeletonLine('title') + skeletonLine('short') +
        '<div class="fw-loading-article-body">' +
          skeletonLine('wide') + skeletonLine('wide') + skeletonLine('medium') +
          skeletonLine('wide') + skeletonLine('short') +
          '<span class="fw-skeleton fw-loading-article-block"></span>' +
          skeletonLine('wide') + skeletonLine('wide') + skeletonLine('medium') +
        '</div>' +
      '</div>'
    );
  }

  function showPageLoading(url) {
    const main = document.querySelector('.page-container');
    if (!main) return;
    const loading = document.createElement('div');
    loading.className = 'region-content fw-page-loading';
    loading.dataset.loadingKind = getPageLoadingKind(url);
    loading.setAttribute('role', 'status');
    loading.setAttribute('aria-live', 'polite');
    loading.innerHTML =
      '<div class="fw-page-loading-status">' +
        '<span class="fw-page-loading-spinner" aria-hidden="true"></span>' +
        '<span>正在加载...</span>' +
      '</div>' +
      '<div class="fw-page-loading-skeleton" aria-hidden="true">' +
        getPageLoadingSkeleton(loading.dataset.loadingKind) +
      '</div>';
    main.replaceChildren(loading);
  }

  async function navigate(input, options) {
    const settings = options || {};
    const mode = settings.mode || 'push';
    const url = new URL(input, location.href);
    if (url.origin !== location.origin) {
      if (mode === 'pop') location.reload();
      else location.assign(url.href);
      return;
    }

    if (requestController) requestController.abort();
    const controller = new AbortController();
    requestController = controller;
    const id = ++navigationId;

    // 在发请求前清空旧正文，覆盖 fetch 和后续路由脚本启动的整个等待，
    // 避免旧页面与新页面混在一起。取消的请求不覆盖后来那次导航的加载态。
    showPageLoading(url);

    try {
      const response = await fetch(url.href, {
        credentials: 'same-origin',
        headers: { Accept: 'text/html' },
        signal: controller.signal,
      });
      if (!response.ok || !/text\/html/i.test(response.headers.get('content-type') || '')) {
        throw new Error('Navigation response is not an HTML page');
      }

      const responseUrl = new URL(response.url || url.href, location.href);
      if (responseUrl.origin !== location.origin) throw new Error('Navigation redirected off-origin');
      // fetch 的 response.url 不含请求 URL 的 hash；浏览器整页导航会保留它。
      // 首页的 #world 等视图完全依赖 hash，软导航必须把它补回最终地址，
      // 否则「首页某个视图 → 登录 → 返回」会落回默认视图。
      if (url.hash && !responseUrl.hash) responseUrl.hash = url.hash;
      const html = await response.text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const preset = getPagePreset(doc);
      if (!preset || !Object.prototype.hasOwnProperty.call(presets, preset)) {
        throw new Error('Page has no supported boot preset');
      }

      if (id !== navigationId || controller.signal.aborted) return;
      isCommitting = true;
      startRouteLifecycle(false);

      replaceWrapperContents(doc);
      copyMetadata(doc, responseUrl);

      if (mode === 'pop') {
        if (location.href !== responseUrl.href) {
          window.history.replaceState(window.history.state, '', responseUrl.href);
        }
      } else {
        updateHistory(responseUrl, mode);
      }

      await executeRouteScripts(doc, preset, id);
      if (id !== navigationId || controller.signal.aborted) return;

      finishRouteLifecycle();
      emitPageChange(responseUrl, preset, mode === 'pop');
      restoreScroll(responseUrl, mode);
      isCommitting = false;
      requestController = null;
    } catch (error) {
      if (controller.signal.aborted || error.name === 'AbortError') return;
      console.error('[navigation] Soft navigation failed; loading the page normally.', error);
      if (mode === 'pop') location.reload();
      else location.assign(url.href);
    } finally {
      if (!isCommitting && id === navigationId) requestController = null;
    }
  }

  function canNavigate(anchor, url, event) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      anchor.hasAttribute('download') ||
      (anchor.target && anchor.target !== '_self') ||
      url.origin !== location.origin ||
      url.protocol !== 'http:' && url.protocol !== 'https:' ||
      /^\/(?:api|local--files)\//.test(url.pathname) ||
      /\.(?:avif|gif|ico|jpe?g|mp3|mp4|pdf|png|svg|webm|webp|woff2?|zip)$/i.test(url.pathname) ||
      url.pathname === location.pathname && url.search === location.search
    ) {
      return false;
    }
    return true;
  }

  document.addEventListener(
    'click',
    function (event) {
      const target = event.target && event.target.nodeType === 1
        ? event.target
        : event.target && event.target.parentElement;
      const anchor = target && target.closest && target.closest('a[href]');
      if (!anchor || isCommitting) return;
      let url;
      try {
        url = new URL(anchor.href, location.href);
      } catch (error) {
        return;
      }
      if (!canNavigate(anchor, url, event)) return;
      event.preventDefault();
      navigate(url.href, { mode: 'push' });
    },
    true,
  );

  window.addEventListener('popstate', function () {
    navigate(location.href, { mode: 'pop' });
  });

  window.addEventListener(
    'scroll',
    function () {
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(function () {
        if (!window.history.state) return;
        window.history.replaceState(
          Object.assign({}, window.history.state, { fwScrollY: window.scrollY }),
          '',
        );
      }, 120);
    },
    { passive: true },
  );

  fw.navigation = {
    configure: function (routePresets) {
      presets = routePresets || {};
    },
    beginInitialRoute: function () {
      startRouteLifecycle(true);
    },
    endInitialRoute: endInitialRoute,
    navigate: navigate,
  };
})();
