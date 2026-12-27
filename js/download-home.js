(function () {
  'use strict';

  const listEl = document.getElementById('dlList');
  const uploadWrap = document.getElementById('dlUploadBtnWrap');
  const searchInput = document.getElementById('dlSearch');
  const searchForm = document.getElementById('dlSearchForm');
  const sortSelect = document.getElementById('dlSort');
  const categoryFilters = document.getElementById('dlCategoryFilters');
  const resultCount = document.getElementById('dlResultCount');
  const statCount = document.getElementById('dlStatCount');
  const statCategories = document.getElementById('dlStatCategories');
  const statDownloads = document.getElementById('dlStatDownloads');

  let allItems = [];
  let activeCategory = '*';
  let requestId = 0;
  const requestedCategory = new URL(location.href).searchParams.get('category');

  if (window.fw.rolesReady) {
    window.fw.rolesReady.then(() => {
      const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
      if (cu && cu.is_owner) uploadWrap.hidden = false;
    });
  }

  function escape(value) {
    return window.fw.esc(String(value == null ? '' : value));
  }

  function formatNumber(value) {
    return new Intl.NumberFormat('zh-CN').format(Math.max(0, Number(value) || 0));
  }

  function formatDate(value) {
    const timestamp = Number(value);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return '日期未知';
    return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date(timestamp));
  }

  function iconMarkup(icon) {
    const value = String(icon || '').trim();
    if (/^https?:\/\//i.test(value) || /^\/(?!\/)/.test(value)) {
      return `<img src="${escape(value)}" alt="" loading="lazy" decoding="async">`;
    }
    return `<span class="dl-resource-icon-text" aria-hidden="true">${escape(value || '⬡')}</span>`;
  }

  function categoryOf(item) {
    return String(item.category || '').trim() || '未分类';
  }

  function updateStats() {
    const categories = new Set(allItems.map(categoryOf));
    const downloads = allItems.reduce((sum, item) => sum + Math.max(0, Number(item.download_count) || 0), 0);
    statCount.textContent = formatNumber(allItems.length);
    statCategories.textContent = formatNumber(categories.size);
    statDownloads.textContent = formatNumber(downloads);
  }

  function renderCategories() {
    const categories = Array.from(new Set(allItems.map(categoryOf))).sort((a, b) =>
      a.localeCompare(b, 'zh-CN'),
    );
    const options = [{ value: '*', label: '全部资源' }].concat(
      categories.map((category) => ({ value: category, label: category })),
    );

    categoryFilters.innerHTML = options
      .map(
        (option) =>
          `<button type="button" class="dl-category-filter" data-category="${escape(option.value)}" aria-pressed="${
            activeCategory === option.value
          }">${escape(option.label)}</button>`,
      )
      .join('');

    categoryFilters.querySelectorAll('[data-category]').forEach((button) => {
      button.addEventListener('click', () => {
        activeCategory = button.getAttribute('data-category') || '*';
        renderCategories();
        renderItems();
      });
    });
  }

  function getVisibleItems() {
    const keyword = searchInput.value.trim().toLocaleLowerCase('zh-CN');
    const filtered = allItems.filter((item) => {
      if (activeCategory !== '*' && categoryOf(item) !== activeCategory) return false;
      if (!keyword) return true;
      return [
        item.name,
        item.category,
        item.version,
        item.os_support,
        item.plugin_type === 'internal' ? '站内插件' : '外部资源',
      ].some((value) => String(value || '').toLocaleLowerCase('zh-CN').includes(keyword));
    });

    const sort = sortSelect.value;
    if (sort === 'popular') {
      filtered.sort((a, b) => (Number(b.download_count) || 0) - (Number(a.download_count) || 0));
    } else if (sort === 'name') {
      filtered.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'));
    } else {
      filtered.sort((a, b) => (Number(b.created_at) || 0) - (Number(a.created_at) || 0));
    }
    return filtered;
  }

  function renderItems() {
    const items = getVisibleItems();
    resultCount.textContent = `显示 ${formatNumber(items.length)} / ${formatNumber(allItems.length)} 项资源`;

    if (!items.length) {
      listEl.innerHTML =
        '<div class="dl-resource-state"><strong>没有找到匹配的资源</strong><p>试试其他关键词或分类。</p></div>';
      return;
    }

    listEl.innerHTML = items
      .map((item) => {
        const name = escape(item.name || '未命名资源');
        const category = escape(categoryOf(item));
        const type = item.plugin_type === 'internal' ? '站内插件' : '下载资源';
        const version = escape(item.version || '未标版本');
        const operatingSystem = escape(item.os_support || '全平台');
        const itemId = encodeURIComponent(String(item.id || ''));
        const date = escape(formatDate(item.created_at));
        const count = formatNumber(item.download_count);

        return `
          <a class="dl-resource-card" href="/download/info.html?id=${escape(itemId)}">
            <div class="dl-resource-icon">${iconMarkup(item.icon)}</div>
            <div class="dl-resource-copy">
              <div class="dl-resource-title-row">
                <h3 class="dl-resource-title">${name}</h3>
                <span class="dl-resource-type">${type}</span>
              </div>
              <div class="dl-resource-meta">
                <span class="dl-resource-category">${category}</span>
                <span>${version}</span>
                <span>${operatingSystem}</span>
                <span>${count} 次下载</span>
                <span>${date}</span>
              </div>
            </div>
          </a>`;
      })
      .join('');
  }

  async function loadItems() {
    const currentRequest = ++requestId;
    listEl.innerHTML =
      '<div class="dl-resource-state"><strong>正在载入资源</strong><p>请稍候…</p></div>';
    resultCount.textContent = '正在加载资源列表…';

    try {
      const response = await fetch('/api/downloads');
      const data = await response.json();
      if (!response.ok || data.error) throw new Error(data.error || '无法读取资源列表');
      if (currentRequest !== requestId) return;

      allItems = Array.isArray(data.downloads) ? data.downloads : [];
      activeCategory = allItems.some((item) => categoryOf(item) === requestedCategory)
        ? requestedCategory
        : '*';
      updateStats();
      renderCategories();
      renderItems();
    } catch (error) {
      if (currentRequest !== requestId) return;
      resultCount.textContent = '';
      listEl.innerHTML = `
        <div class="dl-resource-state">
          <strong>资源列表暂时无法加载</strong>
          <p>${escape(error.message || '请检查网络后重试。')}</p>
          <button type="button" class="acc-btn" id="dlRetry">重新加载</button>
        </div>`;
      document.getElementById('dlRetry').addEventListener('click', loadItems);
    }
  }

  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderItems, 120);
  });
  searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    renderItems();
  });
  sortSelect.addEventListener('change', renderItems);

  if (typeof window.fw.bootTask === 'function') {
    window.fw.bootTask(loadItems());
  } else {
    loadItems();
  }
})();
