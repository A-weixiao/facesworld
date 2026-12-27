(function () {
  'use strict';

  const url = new URL(location.href);
  const id = url.searchParams.get('id');
  const container = document.getElementById('dlContent');

  function escape(value) {
    return window.fw.esc(String(value == null ? '' : value));
  }

  function formatNumber(value) {
    return new Intl.NumberFormat('zh-CN').format(Math.max(0, Number(value) || 0));
  }

  function formatDate(value) {
    const timestamp = Number(value);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return '日期未知';
    return new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(new Date(timestamp));
  }

  function safeLink(value) {
    const href = String(value || '').trim();
    if (/^https?:\/\/[^\s]+$/i.test(href) || /^\/(?!\/)/.test(href)) return href;
    return '';
  }

  function iconMarkup(icon) {
    const value = String(icon || '').trim();
    if (/^https?:\/\//i.test(value) || /^\/(?!\/)/.test(value)) {
      return `<img src="${escape(value)}" alt="" decoding="async">`;
    }
    return `<span class="dl-resource-icon-text" aria-hidden="true">${escape(value || '⬡')}</span>`;
  }

  function linkAttributes(href) {
    return /^https?:\/\//i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : '';
  }

  function showError(title, message) {
    container.innerHTML = `
      <nav class="dl-breadcrumbs" aria-label="面包屑">
        <a href="/">首页</a><span aria-hidden="true">/</span>
        <a href="/download/">资源中心</a><span aria-hidden="true">/</span>
        <span class="dl-current">${escape(title)}</span>
      </nav>
      <div class="dl-resource-state">
        <h1>${escape(title)}</h1>
        <p>${escape(message)}</p>
        <a class="acc-btn" href="/download/">返回资源中心</a>
      </div>`;
  }

  if (!id) {
    showError('资源地址无效', '链接中缺少资源 ID。');
    return;
  }

  let activePlugins = [];
  let activePluginsLoaded = false;
  let activePluginsError = null;
  const fetchActive = fetch('/api/downloads/active')
    .then(async (response) => {
      const data = await response.json();
      if (!response.ok || data.error) throw new Error(data.error || '无法读取插件状态');
      return data;
    })
    .then((data) => {
      if (!data || !Array.isArray(data.plugins)) throw new Error('插件状态响应无效');
      activePlugins = data.plugins;
      activePluginsLoaded = true;
    })
    .catch((error) => {
      activePluginsError = error;
      console.error('Failed to load active download plugins:', error);
    });

  const infoTask = Promise.all([
    fetchActive,
    fetch('/api/downloads/info?id=' + encodeURIComponent(id)).then(async (response) => {
      const data = await response.json();
      if (!response.ok || data.error) throw new Error(data.error || '无法读取资源信息');
      return data;
    }),
  ])
    .then(([, data]) => {
      if (!data.record) throw new Error('找不到该资源');
      render(data.record);
    })
    .catch((error) => {
      showError('资源暂时无法加载', error.message || '请检查网络后重试。');
    });

  if (typeof window.fw.bootTask === 'function') window.fw.bootTask(infoTask);

  function render(record) {
    const isExtension = !!record.parent_id;
    const isInternal = record.plugin_type === 'internal';
    const typeLabel = isExtension
      ? record.is_official
        ? '官方扩展'
        : '社区扩展'
      : isInternal
        ? '站内插件'
        : '下载资源';
    const sourceUrl = safeLink(record.source_code_url);
    const mainFileUrl = safeLink(record.main_file_url);
    const downloadEndpoint = '/api/downloads/file?id=' + encodeURIComponent(record.id);
    const useDownloadEndpoint = !!(record.main_file_url ? mainFileUrl : sourceUrl);
    const downloadHref = useDownloadEndpoint ? downloadEndpoint : sourceUrl;
    const count = formatNumber(record.download_count);
    const createdDate = formatDate(record.created_at);
    const category = String(record.category || '').trim() || '未分类';
    const operatingSystem = String(record.os_support || '').trim() || '全平台';
    const downloadable = !!downloadHref;
    const user = window.fw.getCurrentUser && window.fw.getCurrentUser();
    const canDelete = user && (user.is_owner || user.id === record.author_id);
    const isOwner = !!(user && user.is_owner);

    let downloadAction = '';
    if (isInternal) {
      const isEnabled = activePlugins.some((plugin) => plugin.id === record.id);
      downloadAction = `
        <button type="button" class="dl-primary-action" id="btnTogglePlugin"
          data-action="${isEnabled ? 'disable' : 'enable'}" data-id="${escape(record.id)}"${
            activePluginsLoaded ? '' : ' disabled'
          }>
          ${activePluginsLoaded ? (isEnabled ? '禁用插件' : '启用插件') : '插件状态暂不可用'}
        </button>`;
    } else if (downloadable) {
      downloadAction = `
        <a class="dl-primary-action" href="${escape(downloadHref)}"${
          useDownloadEndpoint ? ' target="_blank" rel="noopener noreferrer"' : linkAttributes(downloadHref)
        }>下载最新版本</a>`;
    } else {
      downloadAction = '<span class="dl-secondary-action" aria-disabled="true">暂无可用文件</span>';
    }

    const sourceAction = sourceUrl
      ? `<a class="dl-secondary-action" href="${escape(sourceUrl)}"${linkAttributes(sourceUrl)}>查看源代码</a>`
      : '';
    const updateAction = isOwner
      ? '<button type="button" class="dl-secondary-action" id="btnUpdateDl">更新资源</button>'
      : '';
    const deleteAction = canDelete
      ? '<button type="button" class="dl-danger-action" id="btnDeleteDl">删除资源</button>'
      : '';

    const dependencies = Array.isArray(record.dependencies) ? record.dependencies : [];
    const dependenciesHtml = dependencies.length
      ? `<ul class="dl-related-list">${dependencies
          .map((dependency) => {
            const required = dependency.type === 'required';
            return `<li><span class="dl-detail-label ${required ? 'is-accent' : ''}">${
              required ? '必需' : '可选'
            }</span> ${escape(dependency.name || '未命名依赖')}${
              dependency.impact ? `<br><span class="dl-tab-empty">${escape(dependency.impact)}</span>` : ''
            }</li>`;
          })
          .join('')}</ul>`
      : '<p class="dl-tab-empty">暂无依赖信息</p>';

    const extensions = Array.isArray(record.extensions) ? record.extensions : [];
    const extensionTab = !isExtension && extensions.length
      ? [{
          id: 'extensions',
          label: `附属资源 (${extensions.length})`,
          content: `<ul class="dl-related-list">${extensions
            .map((extension) => {
              const extensionType = extension.is_official ? '官方' : '社区';
              return `<li><a href="/download/info.html?id=${encodeURIComponent(extension.id)}">${escape(
                extension.name || '未命名资源',
              )}</a><span class="dl-tab-empty"> · ${extensionType}</span></li>`;
            })
            .join('')}</ul>`,
        }]
      : [];

    const tabs = [
      {
        id: 'intro',
        label: '介绍',
        content: record.text_intro
          ? window.fw.renderMarkdown(record.text_intro)
          : '<p class="dl-tab-empty">作者尚未添加介绍。</p>',
      },
      {
        id: 'changelog',
        label: '更新日志',
        content: record.text_changelog
          ? window.fw.renderMarkdown(record.text_changelog)
          : '<p class="dl-tab-empty">暂无更新日志。</p>',
      },
      {
        id: 'license',
        label: '许可证',
        content: record.text_license
          ? `<div class="dl-license-text">${escape(record.text_license)}</div>`
          : '<p class="dl-tab-empty">作者尚未提供许可证信息。</p>',
      },
      {
        id: 'source',
        label: '源代码',
        content: sourceUrl
          ? `<a href="${escape(sourceUrl)}"${linkAttributes(sourceUrl)}>打开源代码或项目仓库</a>`
          : '<p class="dl-tab-empty">作者尚未提供源代码链接。</p>',
      },
      ...extensionTab,
    ];

    const tabsHtml = `
      <div class="dl-tabs" data-fw-tabs>
        <div role="tablist" aria-label="资源详情">
          ${tabs
            .map(
              (tab, index) => `
                <button type="button" role="tab" id="dl-tab-${tab.id}" aria-controls="dl-panel-${tab.id}"
                  data-fw-tab="dl-panel-${tab.id}" aria-selected="${index === 0 ? 'true' : 'false'}">
                  ${escape(tab.label)}
                </button>`,
            )
            .join('')}
        </div>
        ${tabs
          .map(
            (tab, index) => `
              <section id="dl-panel-${tab.id}" role="tabpanel" aria-labelledby="dl-tab-${tab.id}"${
                index ? ' hidden' : ''
              }>${tab.content}</section>`,
          )
          .join('')}
      </div>`;

    const warningHtml = isInternal
      ? `<div class="notice-box dl-plugin-warning">
          <div class="text">
            <strong>插件安全提示</strong><br>
            站内插件会直接影响你看到的页面样式。启用前请先查看源代码；插件仅支持 CSS。
            ${
              activePluginsError
                ? '<p>无法读取插件状态，请刷新页面后重试。</p>'
                : ''
            }
          </div>
        </div>`
      : '';

    document.title = `${String(record.name || '资源详情')} · Face's World资源中心`;
    container.innerHTML = `
      <nav class="dl-breadcrumbs" aria-label="面包屑">
        <a href="/">首页</a><span aria-hidden="true">/</span>
        <a href="/download/">资源中心</a><span aria-hidden="true">/</span>
        <a href="/download/?category=${encodeURIComponent(category)}">${escape(category)}</a>
        <span aria-hidden="true">/</span><span class="dl-current">${escape(record.name || '资源详情')}</span>
      </nav>

      <header class="dl-detail-hero">
        <div class="dl-resource-icon dl-detail-icon">${iconMarkup(record.icon)}</div>
        <div class="dl-detail-heading">
          <div class="dl-detail-labels">
            <span class="dl-detail-label is-accent">${escape(typeLabel)}</span>
            <span class="dl-detail-label">${escape(category)}</span>
            ${record.is_official ? '<span class="dl-detail-label">官方发布</span>' : ''}
          </div>
          <h1>${escape(record.name || '未命名资源')}</h1>
          <p class="dl-detail-subtitle">版本 ${escape(record.version || '未标版本')} · ${escape(
            operatingSystem,
          )}</p>
          ${isExtension ? '<p class="dl-detail-subtitle">此扩展需要配合主资源使用。</p>' : ''}
          <div class="dl-detail-actions">
            ${downloadAction}${sourceAction}${updateAction}${deleteAction}
          </div>
        </div>
      </header>

      <div class="dl-detail-layout">
        <main class="dl-detail-main">
          ${warningHtml}
          ${tabsHtml}
          <footer class="dl-detail-footer">
            本资源由用户提供，本站仅提供存储与展示。若资源侵犯您的权益，请
            <a href="/privacy#版权投诉">联系我们</a>，我们将依法核实并处理。
          </footer>
        </main>
        <aside class="dl-detail-sidebar" aria-label="资源信息">
          <section class="dl-side-panel">
            <h2>资源概览</h2>
            <div class="dl-download-count"><strong>${count}</strong><span>次下载</span></div>
            <dl class="dl-meta-list">
              <div class="dl-meta-row"><dt>当前版本</dt><dd>${escape(record.version || '未标版本')}</dd></div>
              <div class="dl-meta-row"><dt>分类</dt><dd>${escape(category)}</dd></div>
              <div class="dl-meta-row"><dt>适用平台</dt><dd>${escape(operatingSystem)}</dd></div>
              <div class="dl-meta-row"><dt>资源类型</dt><dd>${escape(typeLabel)}</dd></div>
              <div class="dl-meta-row"><dt>收录时间</dt><dd>${escape(createdDate)}</dd></div>
            </dl>
          </section>
          <section class="dl-side-panel">
            <h2>依赖要求</h2>
            ${dependenciesHtml}
          </section>
        </aside>
      </div>`;

    bindActions(record);
  }

  function bindActions(record) {
    const updateButton = document.getElementById('btnUpdateDl');
    if (updateButton) {
      updateButton.onclick = async () => {
        const newVersion = await window.fw.ui.prompt('请输入新版本号（如 v1.1.0）:', {
          defaultValue: record.version,
        });
        if (!newVersion) return;
        if (!/^v\d+\.\d+\.\d+$/.test(newVersion)) {
          await window.fw.ui.alert('版本号格式错误');
          return;
        }

        const note = await window.fw.ui.prompt('本次更新内容（一句话）:');
        if (note === null) return;

        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.onchange = async () => {
          const file = fileInput.files && fileInput.files[0];
          if (file && file.size > 10 * 1024 * 1024) {
            await window.fw.ui.alert('文件超过 10MB');
            return;
          }

          try {
            const fileData = file
              ? await new Promise((resolve, reject) => {
                  const reader = new FileReader();
                  reader.onload = () => resolve(reader.result);
                  reader.onerror = () => reject(new Error('无法读取所选文件'));
                  reader.readAsDataURL(file);
                })
              : null;

            updateButton.disabled = true;
            updateButton.textContent = '更新中…';
            const response = await fetch('/api/downloads', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: record.id,
                version: newVersion,
                update_note: note,
                main_file_data: fileData,
              }),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || '更新失败');
            await window.fw.ui.alert('更新成功', { type: 'success' });
            location.reload();
          } catch (error) {
            await window.fw.ui.alert(error.message || '更新失败', { type: 'error' });
            updateButton.disabled = false;
            updateButton.textContent = '更新资源';
          }
        };
        fileInput.click();
      };
    }

    const toggleButton = document.getElementById('btnTogglePlugin');
    if (toggleButton) {
      toggleButton.onclick = async () => {
        const action = toggleButton.getAttribute('data-action');
        toggleButton.disabled = true;
        toggleButton.textContent = action === 'enable' ? '启用中…' : '禁用中…';

        try {
          const response = await fetch('/api/downloads/enable', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ download_id: record.id, action }),
          });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || '操作失败');

          if (action === 'enable') {
            applyPluginStyle(record);
            toggleButton.setAttribute('data-action', 'disable');
            toggleButton.textContent = '禁用插件';
            if (!activePlugins.some((plugin) => plugin.id === record.id)) {
              activePlugins.push({ id: record.id });
            }
            if (window.fw.ui && window.fw.ui.toast) {
              window.fw.ui.toast('已启用插件', {
                type: 'success',
                ms: 6000,
                action: {
                  label: '立即应用',
                  onClick: () => {
                    applyPluginStyle(record);
                    window.fw.ui.toast('样式已应用', { type: 'success', ms: 2500 });
                  },
                },
              });
            }
          } else {
            removePluginStyle(record);
            toggleButton.setAttribute('data-action', 'enable');
            toggleButton.textContent = '启用插件';
            activePlugins = activePlugins.filter((plugin) => plugin.id !== record.id);
            if (window.fw.ui && window.fw.ui.toast) {
              window.fw.ui.toast('已禁用插件', { type: 'info' });
            }
          }
        } catch (error) {
          await window.fw.ui.alert(error.message || '操作失败', { type: 'error' });
          toggleButton.textContent = action === 'enable' ? '启用插件' : '禁用插件';
        } finally {
          toggleButton.disabled = false;
        }
      };
    }

    const deleteButton = document.getElementById('btnDeleteDl');
    if (deleteButton) {
      deleteButton.onclick = async () => {
        const confirmed = await window.fw.ui.confirm('确定要永久删除该资源吗？此操作不可恢复。', {
          type: 'danger',
        });
        if (!confirmed) return;

        deleteButton.disabled = true;
        deleteButton.textContent = '删除中…';
        try {
          const response = await fetch(
            '/api/downloads?id=' + encodeURIComponent(String(record.id)),
            { method: 'DELETE' },
          );
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || '删除失败');
          await window.fw.ui.alert('资源已删除', { type: 'success' });
          location.href = '/download/';
        } catch (error) {
          await window.fw.ui.alert(error.message || '删除失败', { type: 'error' });
          deleteButton.disabled = false;
          deleteButton.textContent = '删除资源';
        }
      };
    }
  }

  function applyPluginStyle(record) {
    const url = String(record.main_file_url || '').split(/[?#]/)[0];
    if (!/\.css$/i.test(url)) return false;

    const existing = document.querySelector('link[data-plugin-id="' + record.id + '"]');
    if (existing) return true;

    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = record.main_file_url;
    link.setAttribute('data-plugin-id', record.id);
    document.head.appendChild(link);
    return true;
  }

  function removePluginStyle(record) {
    const link = document.querySelector('link[data-plugin-id="' + record.id + '"]');
    if (link) link.remove();
  }
})();
