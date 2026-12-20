(function () {
  'use strict';

  const listEl = document.getElementById('dlList');
  const uploadWrap = document.getElementById('dlUploadBtnWrap');
  const searchInput = document.getElementById('dlSearch');

  let allItems = []; // 缓存原始数据

  // 检查站长权限
  if (window.fw.rolesReady) {
    window.fw.rolesReady.then(() => {
      const cu = window.fw.getCurrentUser && window.fw.getCurrentUser();
      if (cu && cu.is_owner) uploadWrap.hidden = false;
    });
  }

  // 首屏闸门：等资源卡片渲染完再显示，避免空列表先出现再撑开。
  const downloadsTask = fetch('/api/downloads')
    .then((r) => r.json())
    .then((data) => {
      if (data.error) throw new Error(data.error);
      allItems = data.downloads || [];
      render(allItems);
    })
    .catch((e) => {
      listEl.innerHTML =
        '<div style="grid-column: 1/-1; text-align: center; color: #e05050; padding: 40px;">加载失败：' +
        window.fw.esc(e.message) +
        '</div>';
    });
  if (typeof window.fw.bootTask === 'function') {
    window.fw.bootTask(downloadsTask);
  }

  // 搜索事件
  if (searchInput) {
    let timer = null;
    searchInput.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const kw = this.value.trim().toLowerCase();
        if (!kw) {
          render(allItems);
        } else {
          const filtered = allItems.filter(
            (item) =>
              (item.name || '').toLowerCase().includes(kw) ||
              (item.category || '').toLowerCase().includes(kw),
          );
          render(filtered);
        }
      }, 200);
    });
  }

  function render(items) {
    if (!items || !items.length) {
      listEl.innerHTML =
        '<div style="grid-column: 1/-1; text-align: center; color: var(--text-muted); padding: 40px;">没有匹配的资源</div>';
      return;
    }

    listEl.innerHTML = items
      .map((item) => {
        let iconHtml = '';
        if (item.icon) {
          if (item.icon.startsWith('http') || item.icon.startsWith('/')) {
            iconHtml = `<img class="dl-card-icon" src="${window.fw.esc(item.icon)}" alt="">`;
          } else {
            iconHtml = `<div class="dl-card-icon">${item.icon}</div>`;
          }
        } else {
          iconHtml = `<div class="dl-card-icon" style="background:var(--bg-content);">📦</div>`;
        }

        return `
        <a href="/download/info.html?id=${window.fw.esc(item.id)}" class="dl-card">
          ${iconHtml}
          <div class="dl-card-info">
            <div class="dl-card-title">${window.fw.esc(item.name)}</div>
            <div class="dl-card-version">版本 ${window.fw.esc(item.version)} · ${item.download_count || 0} 次下载</div>
            ${item.category ? `<div class="dl-card-category">${window.fw.esc(item.category)}</div>` : ''}
          </div>
        </a>
      `;
      })
      .join('');
  }
})();
